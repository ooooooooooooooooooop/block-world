import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDialoguePicker,
  resolveDialogueZone,
  resolveNpcPersona,
} from '../src/npc-dialogue.mjs';
import {
  audioPreferences,
  createCityAudio,
  guideAudioPreferences,
} from '../src/city-audio.mjs';

const poi = (id, name, x, z, category = '城市游览', extra = {}) => ({
  id, name, category, world: { x, y: 0, z }, ...extra,
});
const zonePois = new Map([
  ['cs-prd-70eee17876', poi('cs-prd-70eee17876', '太平街', -3306, 326, '历史街区')],
  ['cs-prd-94383b3f5e', poi('cs-prd-94383b3f5e', '贾谊故居', -3300, 435, '故居')],
  ['cs-prd-fccc3ef517', poi('cs-prd-fccc3ef517', '五一广场', -2766, 7)],
  ['cs-prd-04272c9c79', poi('cs-prd-04272c9c79', '橘子洲', -4299, 1147, '洲岛景区')],
  ['cs-prd-65a73941e5', poi('cs-prd-65a73941e5', '橘子洲青年毛泽东艺术雕塑', -4428, 3216, '雕塑地标')],
  ['cs-prd-7e7dbeef49', poi('cs-prd-7e7dbeef49', '岳麓山', -6772, 1003, '山岳景区')],
  ['cs-prd-8fd28c3acb', poi('cs-prd-8fd28c3acb', '杜甫江阁', -3620, 1283, '历史建筑')],
  ['cs-prd-fdf01f852b', poi('cs-prd-fdf01f852b', '隆平水稻博物馆', 5270, 791, '博物馆')],
]);
const at = (id) => {
  const { x, z } = zonePois.get(id).world;
  return { x, z };
};

test('dialogue zones prioritize old street over Wuyi at both western-edge landmarks', () => {
  for (const id of ['cs-prd-70eee17876', 'cs-prd-94383b3f5e']) {
    assert.equal(resolveDialogueZone(at(id), zonePois, { inWuyi: true }), 'old-street');
  }
  const edge = { x: -3306 + 200, z: 326 };
  assert.equal(resolveDialogueZone(edge, zonePois, { inWuyi: true }), 'wuyi');
  assert.equal(resolveDialogueZone(edge, zonePois, { inWuyi: false }), 'old-street');
});

test('dialogue zones cover Wuyi, Juzizhou, Yuelu and riverfront before generic culture', () => {
  assert.equal(resolveDialogueZone({ x: 0, z: 0 }, new Map(), { inWuyi: true }), 'wuyi');
  assert.equal(resolveDialogueZone(at('cs-prd-fccc3ef517'), zonePois), 'wuyi');
  assert.equal(resolveDialogueZone(at('cs-prd-65a73941e5'), zonePois), 'juzizhou');
  assert.equal(resolveDialogueZone(at('cs-prd-7e7dbeef49'), zonePois), 'yuelu');
  assert.equal(resolveDialogueZone(at('cs-prd-8fd28c3acb'), zonePois), 'riverfront');
  assert.equal(resolveDialogueZone(at('cs-prd-fdf01f852b'), zonePois), 'park-culture');
  assert.equal(resolveDialogueZone({ x: 20000, z: 20000 }, zonePois), 'street-default');
});

test('regional names and ambience weights provide deterministic zone fallbacks', () => {
  const empty = new Map(), remote = { x: 20000, z: 20000 };
  assert.equal(resolveDialogueZone({ ...remote, place: { name: '橘子洲洲头' } }, empty), 'juzizhou');
  assert.equal(resolveDialogueZone({ ...remote, place: { name: '岳麓山南门' } }, empty), 'yuelu');
  assert.equal(resolveDialogueZone(remote, empty, { ambience: { weights: { water: 0.46 } } }), 'riverfront');
  assert.equal(resolveDialogueZone(remote, empty, { ambience: { weights: { green: 0.56 } } }), 'park-culture');
  assert.equal(resolveDialogueZone({ ...remote, nearestPoi: { name: '岳麓山', distance: 9000 } }, empty), 'street-default');
  assert.equal(resolveDialogueZone(remote, empty, { ambience: { weights: { water: 0.45, green: 0.55 } } }), 'street-default');
});

test('NPC persona keeps base roles or deterministically selects a zone-local role', () => {
  assert.deepEqual(resolveNpcPersona(0, '旅行者', 'wuyi'), { roleKey: 'traveler', role: '旅行者' });
  assert.deepEqual(resolveNpcPersona(8, '旅行者', 'wuyi'), { roleKey: 'photographer', role: '摄影爱好者' });
  assert.deepEqual(resolveNpcPersona(24, '旅行者', 'wuyi'), { roleKey: 'tea-clerk', role: '茶饮店员' });
  assert.deepEqual(resolveNpcPersona(8, '旅行者', 'yuelu'), { roleKey: 'student', role: '高校学生' });
  assert.deepEqual(resolveNpcPersona(8, '散步的市民', 'street-default'), { roleKey: 'local-elder', role: '本地老口子' });
  assert.deepEqual(resolveNpcPersona(24, '旅行者', 'wuyi'), resolveNpcPersona(24, '旅行者', 'wuyi'));
});

function bucket(zoneId, roleKey, role, count = 4, time = 'day') {
  const bucketKey = `${zoneId}:${roleKey}:${time}`;
  return {
    bucketKey, zoneId, zoneLabel: zoneId, roleKey, role, time,
    entries: Array.from({ length: count }, (_, index) => ({
      id: `${bucketKey}:${index + 1}`,
      greeting: `${bucketKey} 开场 ${index + 1}`,
      followUp: `${bucketKey} 延伸 ${index + 1}`,
      directionLead: `${bucketKey} 慢走 ${index + 1}`,
      mood: '松弛',
    })),
  };
}
function dialogueDocument(records) {
  return { schemaVersion: 1, contentScope: 'expressive-dialogue-only', byBucket: Object.fromEntries(records.map((record) => [record.bucketKey, record])) };
}

test('dialogue picker rotates without consecutive repeats and retains entry metadata', () => {
  const picker = createDialoguePicker(dialogueDocument([bucket('wuyi', 'photographer', '摄影爱好者')]));
  const picks = Array.from({ length: 12 }, () => picker.pick({ zoneId: 'wuyi', role: '摄影爱好者', time: 'day', npcSeed: 8 }));
  for (let index = 1; index < picks.length; index += 1) assert.notEqual(picks[index].id, picks[index - 1].id);
  assert.equal(picks[0].zoneId, 'wuyi');
  assert.equal(picks[0].role, '摄影爱好者');
  assert.equal(picks[0].bucketKey, 'wuyi:photographer:day');
});

test('dialogue picker degrades through citizen and street-default to null', () => {
  const picker = createDialoguePicker(dialogueDocument([
    bucket('yuelu', 'student', '高校学生'),
    bucket('wuyi', 'citizen', '散步的市民'),
    bucket('street-default', 'student', '高校学生'),
    bucket('street-default', 'citizen', '散步的市民'),
  ]));
  assert.equal(picker.pick({ zoneId: 'yuelu', role: '高校学生', time: 'day' }).bucketKey, 'yuelu:student:day');
  assert.equal(picker.pick({ zoneId: 'wuyi', role: '高校学生', time: 'day' }).bucketKey, 'wuyi:citizen:day');
  assert.equal(picker.pick({ zoneId: 'juzizhou', role: '高校学生', time: 'day' }).bucketKey, 'street-default:student:day');
  assert.equal(picker.pick({ zoneId: 'juzizhou', role: '茶饮店员', time: 'day' }).bucketKey, 'street-default:citizen:day');
  assert.equal(picker.pick({ zoneId: 'juzizhou', role: '高校学生', time: 'night' }), null);
  assert.equal(createDialoguePicker(null).pick({ zoneId: 'wuyi', role: '旅行者', time: 'day' }), null);
});

function fakeContext() {
  const ctx = { sampleRate: 100, currentTime: 0, state: 'suspended', destination: {}, started: 0, stopped: 0 };
  const param = () => ({ value: 0, setTargetAtTime(value) { this.value = value; }, setValueAtTime(value) { this.value = value; }, cancelScheduledValues() {} });
  const node = () => ({ connect() { return this; }, disconnect() {} });
  ctx.createGain = () => ({ ...node(), gain: param() });
  ctx.createBiquadFilter = () => ({ ...node(), frequency: param(), Q: param() });
  ctx.createBufferSource = () => ({ ...node(), start() { ctx.started += 1; }, stop() { ctx.stopped += 1; } });
  ctx.createBuffer = (channels, length) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, numberOfChannels: channels, getChannelData: (channel) => data[channel] };
  };
  ctx.resume = async () => { ctx.state = 'running'; };
  ctx.suspend = async () => { ctx.state = 'suspended'; };
  ctx.close = async () => { ctx.state = 'closed'; };
  return ctx;
}

class FakeAudio {
  constructor() {
    this.listeners = new Map();
    this.paused = true;
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.volume = 1;
  }
  addEventListener(name, listener) {
    const listeners = this.listeners.get(name) ?? new Set();
    listeners.add(listener); this.listeners.set(name, listeners);
  }
  emit(name) { for (const listener of this.listeners.get(name) ?? []) listener(); }
  play() { this.playCalls += 1; this.paused = false; this.emit('playing'); return Promise.resolve(); }
  pause() { this.pauseCalls += 1; if (!this.paused) { this.paused = true; this.emit('pause'); } }
}
function audioHarness(options = {}) {
  const made = [];
  const audio = createCityAudio({
    contextFactory: options.contextFactory ?? (() => fakeContext()),
    guidePreferences: options.guidePreferences,
    audioFactory: () => { const element = new FakeAudio(); if (options.decorate) options.decorate(element); made.push(element); return element; },
  });
  return { audio, made };
}

test('guide autoplay defaults off and preserves explicit opt-in', () => {
  assert.deepEqual(audioPreferences(null), { enabled: false, volume: 0.35, musicVolume: 0.4 });
  assert.deepEqual(audioPreferences({ enabled: 'true', volume: 4 }), { enabled: false, volume: 1, musicVolume: 0.4 });
  assert.deepEqual(guideAudioPreferences(null), { enabled: true, autoPlay: false, volume: 0.85 });
  assert.deepEqual(guideAudioPreferences({ autoPlay: true }), { enabled: true, autoPlay: true, volume: 0.85 });
  assert.deepEqual(guideAudioPreferences({ enabled: false, autoPlay: false, volume: 4 }), { enabled: false, autoPlay: false, volume: 1 });
});

test('guide playback is independent of disabled ambience and stop restores idle', async () => {
  const { audio, made } = audioHarness();
  const states = []; audio.onGuideChange((state) => states.push(state.status));
  assert.equal(await audio.playGuide({ id: 'a', url: '/a.mp3', title: '甲', transcript: '导览甲' }), true);
  assert.equal(audio.evidence().contextsCreated, 0);
  assert.equal(audio.guideState().status, 'playing');
  assert.equal(made[0].volume, 0.85);
  audio.stopGuide();
  assert.equal(made[0].paused, true);
  assert.equal(audio.guideState().status, 'idle');
  assert.ok(states.includes('playing') && states.includes('idle'));
  await audio.dispose();
});

test('guide ducks only the ambience chain and preserves its master preference', async () => {
  const context = fakeContext(), { audio } = audioHarness({ contextFactory: () => context });
  await audio.setActive(true); await audio.setEnabled(true); audio.setVolume(0.6);
  assert.equal(audio.evidence().graph.master, 0.6);
  assert.equal(audio.evidence().graph.duck, 1);
  await audio.playGuide({ id: 'a', url: '/a.mp3' });
  assert.equal(audio.evidence().graph.master, 0.6);
  assert.equal(audio.evidence().graph.duck, 0.28);
  audio.stopGuide();
  assert.equal(audio.evidence().graph.master, 0.6);
  assert.equal(audio.evidence().graph.duck, 1);
  await audio.dispose();
});

test('overlapping guide requests pause the old element and stale completion cannot switch back', async () => {
  const pending = [];
  const { audio, made } = audioHarness({ decorate: (element) => {
    element.play = () => { element.playCalls += 1; return new Promise((resolve) => pending.push(resolve)); };
  } });
  const first = audio.playGuide({ id: 'first', url: '/first.mp3', title: '第一' });
  const second = audio.playGuide({ id: 'second', url: '/second.mp3', title: '第二' });
  assert.equal(made.length, 2); assert.equal(made[0].paused, true);
  pending[1](); await second;
  pending[0](); assert.equal(await first, false);
  assert.equal(audio.guideState().id, 'second');
  assert.equal(audio.guideState().status, 'playing');
  audio.stopGuide(); await audio.dispose();
});

test('setActive(false) pauses a guide, restores duck and does not auto-resume it', async () => {
  const context = fakeContext(), { audio, made } = audioHarness({ contextFactory: () => context });
  await audio.setActive(true); await audio.setEnabled(true);
  await audio.playGuide({ id: 'a', url: '/a.mp3' });
  await audio.setActive(false);
  assert.equal(made[0].paused, true);
  assert.equal(audio.guideState().status, 'paused');
  assert.equal(audio.evidence().graph.duck, 1);
  await audio.setActive(true);
  assert.equal(audio.guideState().status, 'paused');
  assert.equal(made[0].playCalls, 1);
  await audio.dispose();
});

test('play rejection, decoding errors and disabled guides silently return to idle', async () => {
  const denied = audioHarness({ decorate: (element) => {
    element.play = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
  } });
  assert.equal(await denied.audio.playGuide({ id: 'denied', url: '/missing.mp3' }), false);
  assert.equal(denied.audio.guideState().status, 'idle');
  await denied.audio.dispose();

  const failed = audioHarness({ decorate: (element) => {
    element.play = () => { element.emit('error'); return Promise.reject(new Error('decode')); };
  } });
  assert.equal(await failed.audio.playGuide({ id: 'bad', url: '/bad.mp3' }), false);
  assert.equal(failed.audio.guideState().status, 'idle');
  await failed.audio.dispose();

  const disabled = audioHarness({ guidePreferences: { enabled: false } });
  assert.equal(await disabled.audio.playGuide({ id: 'a', url: '/a.mp3' }), false);
  assert.equal(disabled.made.length, 0);
  await disabled.audio.dispose();
});

test('ending playback and disabling guide preferences restore duck and release state', async () => {
  const context = fakeContext(), { audio, made } = audioHarness({ contextFactory: () => context });
  await audio.setActive(true); await audio.setEnabled(true);
  await audio.playGuide({ id: 'a', url: '/a.mp3' });
  made[0].emit('ended');
  assert.equal(audio.guideState().status, 'idle');
  assert.equal(audio.evidence().graph.duck, 1);
  await audio.playGuide({ id: 'b', url: '/b.mp3' });
  audio.setGuidePreferences({ enabled: false, volume: 0.4 });
  assert.equal(made[1].paused, true);
  assert.equal(audio.guideState().status, 'idle');
  assert.equal(audio.evidence().graph.duck, 1);
  await audio.dispose();
});
