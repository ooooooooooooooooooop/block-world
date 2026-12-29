import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIREWORKS_SCHEDULE,
  createJuzizhouFireworks,
  localize,
  resolveFireworksWindow,
} from '../src/juzizhou-fireworks.mjs';

test('daily-evening-experience rule honors honest provenance and bilingual labels', () => {
  const dailyRule = FIREWORKS_SCHEDULE.find(r => r.id === 'daily-evening-experience');
  assert.ok(dailyRule, 'FIREWORKS_SCHEDULE should include daily-evening-experience');
  assert.equal(dailyRule.kind, 'daily');
  assert.equal(dailyRule.enabled, true);
  assert.equal(dailyRule.provenance, 'authored-local');
  assert.equal(dailyRule.sourceUrl, null);
  assert.match(dailyRule.note, /非官方真实燃放公告/);

  const satRule = FIREWORKS_SCHEDULE.find(r => r.id === 'weekly-saturday-evening');
  assert.ok(satRule && satRule.finaleS > dailyRule.finaleS, 'Saturday special should keep a longer finaleS than nightly');

  assert.equal(localize('schedule.daily_evening', 'zh-CN'), '每晚常规体验时段');
  assert.equal(localize('schedule.daily_evening', 'en'), 'Nightly Regular Experience Slot');
});

test('Sunday through Friday activate during the nightly 20:00-20:30 window', () => {
  // 2026-12-13 (Sun) .. 2026-12-18 (Fri)
  const nonSaturdayDates = [
    '2026-12-13', // Sun
    '2026-12-14', // Mon
    '2026-12-15', // Tue
    '2026-12-16', // Wed
    '2026-12-17', // Thu
    '2026-12-18', // Fri
  ];

  for (const isoDay of nonSaturdayDates) {
    const pre = resolveFireworksWindow(new Date(`${isoDay}T19:57:00+08:00`));
    assert.equal(pre.active, false, `${isoDay} 19:57 should be pre-window`);
    assert.equal(pre.phase, 'pre');
    assert.equal(pre.ruleId, 'daily-evening-experience');

    const show = resolveFireworksWindow(new Date(`${isoDay}T20:15:00+08:00`));
    assert.equal(show.active, true, `${isoDay} 20:15 should be active`);
    assert.equal(show.phase, 'show');
    assert.equal(show.ruleId, 'daily-evening-experience');

    const finale = resolveFireworksWindow(new Date(`${isoDay}T20:29:00+08:00`));
    assert.equal(finale.active, true, `${isoDay} 20:29 should be in finale`);
    assert.equal(finale.phase, 'finale');
    assert.equal(finale.ruleId, 'daily-evening-experience');

    const post = resolveFireworksWindow(new Date(`${isoDay}T20:35:00+08:00`));
    assert.equal(post.active, false, `${isoDay} 20:35 should be inactive after nightly show`);
    assert.equal(post.phase, 'post');
    assert.equal(post.cancelledReason, 'off-schedule');
  }
});

test('Saturday and national holidays prioritize special slots without overlapping daily trigger', () => {
  // Saturday 2026-12-19: 20:15 must NOT trigger daily; 20:35 triggers weekly-saturday-evening
  const satEarly = resolveFireworksWindow(new Date('2026-12-19T20:15:00+08:00'));
  assert.equal(satEarly.active, false);
  assert.equal(satEarly.ruleId, 'weekly-saturday-evening');

  const satShow = resolveFireworksWindow(new Date('2026-12-19T20:35:00+08:00'));
  assert.equal(satShow.active, true);
  assert.equal(satShow.phase, 'show');
  assert.equal(satShow.ruleId, 'weekly-saturday-evening');

  // Holidays (New Year 2026-01-01 Thu, Labor Day 2026-05-01 Fri, National Day 2026-10-01 Thu)
  const holidays = [
    ['2026-01-01', 'holiday-new-year-day'],
    ['2026-05-01', 'holiday-labor-day'],
    ['2026-10-01', 'holiday-national-day'],
  ];
  for (const [isoDay, expectedRuleId] of holidays) {
    const early = resolveFireworksWindow(new Date(`${isoDay}T20:15:00+08:00`));
    assert.equal(early.active, false, `${isoDay} 20:15 should defer to holiday slot`);
    assert.equal(early.ruleId, expectedRuleId);

    const show = resolveFireworksWindow(new Date(`${isoDay}T20:35:00+08:00`));
    assert.equal(show.active, true, `${isoDay} 20:35 should activate holiday slot`);
    assert.equal(show.ruleId, expectedRuleId);
  }
});

test('daytime 14:00, midnight rollover 23:59->00:00, and rain stay safely inactive', () => {
  const daytime = resolveFireworksWindow(new Date('2026-12-16T14:00:00+08:00'));
  assert.equal(daytime.active, false);
  assert.equal(daytime.cancelledReason, 'off-schedule');

  const beforeMidnight = resolveFireworksWindow(new Date('2026-12-16T23:59:30+08:00'));
  assert.equal(beforeMidnight.active, false);
  assert.equal(beforeMidnight.cancelledReason, 'off-schedule');

  const afterMidnight = resolveFireworksWindow(new Date('2026-12-17T00:00:30+08:00'));
  assert.equal(afterMidnight.active, false);
  assert.equal(afterMidnight.cancelledReason, 'off-schedule');

  const rainyNight = resolveFireworksWindow(new Date('2026-12-16T20:15:00+08:00'), { weather: 'rain' });
  assert.equal(rainyNight.active, false);
  assert.equal(rainyNight.visibilityFactor, 0);
  assert.equal(rainyNight.cancelledReason, 'weather-rain');
  assert.equal(rainyNight.ruleId, 'daily-evening-experience');
});

test('repeated resolveFireworksWindow calls are idempotent and nightly 3D simulation spawns stars on Wednesday', () => {
  const wed = new Date('2026-12-16T20:15:00+08:00');
  const first = resolveFireworksWindow(wed);
  const second = resolveFireworksWindow(wed);
  assert.deepEqual(first, second);

  const fw = createJuzizhouFireworks({ quality: 'low', seed: 20261216 });
  const startMs = new Date('2026-12-16T20:00:00+08:00').getTime();
  for (let i = 0; i < 160; i++) {
    fw.update(0.05, {
      date: new Date(startMs + i * 50),
      weather: 'clear',
      cameraPosition: { x: -4446.42, y: 31.4, z: 3500.61 },
    });
  }
  const starMesh = fw.root.getObjectByName('juzizhou-fireworks-stars');
  assert.ok(starMesh.count > 0, 'Wednesday nightly slot should spawn active 3D stars');
  fw.dispose();
});
