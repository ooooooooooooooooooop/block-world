import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChangshaLifeFeed,
  estimateNearbyTransitArrivals,
} from '../src/phone-app-features.mjs';

const FORBIDDEN_ZH = ['打卡', '网红', '明信片', '印章', '游客', '攻略', '必去', '必吃', '摆拍', '任务', '解锁', '奖励', '签到', '体力'];
const FORBIDDEN_EN = ['check-in', 'checkin', 'postcard', 'stamp', 'tourist', 'influencer', 'must-visit', 'must-eat', 'quest', 'unlock', 'reward', 'daily login', 'stamina'];

function collectStrings(value, bucket = []) {
  if (typeof value === 'string') {
    bucket.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, bucket);
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collectStrings(child, bucket);
  }
  return bucket;
}

test('blue-hour 19.05h clear feed delivers river breeze comfort and weekend fireworks + cruise countdown', () => {
  const feed = buildChangshaLifeFeed({ hour: 19.05, weather: 'clear', district: 'xiangjiang', dayOfWeek: 6 });

  assert.equal(feed.meta.district, 'xiangjiang');
  assert.equal(feed.meta.timeText, '19:03');
  assert.equal(feed.comfort.timeSlot, 'blue-hour');
  assert.ok(feed.comfort.feelsLikeC >= 20 && feed.comfort.feelsLikeC <= 23);
  assert.match(feed.comfort.summary.zh, /江边微风.*散步吹风正舒服/);
  assert.match(feed.comfort.summary.en, /river breeze/i);

  assert.equal(feed.waterfrontSchedule.isWeekend, true);
  assert.equal(feed.waterfrontSchedule.hasFireworks, true);
  assert.equal(feed.waterfrontSchedule.mode, 'fireworks-countdown');
  assert.equal(feed.waterfrontSchedule.fireworksTime, '20:30');
  assert.equal(feed.waterfrontSchedule.fireworksCountdownMin, 87);
  assert.equal(feed.waterfrontSchedule.nextCruiseTime, '19:30');
  assert.equal(feed.waterfrontSchedule.nextCruiseCountdownMin, 27);
  assert.equal(feed.waterfrontSchedule.cruiseFareYuan, 118);
  assert.match(feed.waterfrontSchedule.headline.zh, /橘子洲烟花倒计时 87 分钟/);
  assert.match(feed.waterfrontSchedule.detail.zh, /湘江夜游船下一班 19:30/);
});

test('weekday evening silently shows regular Xiangjiang river cruises without fireworks countdown', () => {
  const feed = buildChangshaLifeFeed({ hour: 19.1, weather: 'clear', district: 'wuyi', dayOfWeek: 3 });

  assert.equal(feed.waterfrontSchedule.isWeekend, false);
  assert.equal(feed.waterfrontSchedule.hasFireworks, false);
  assert.equal(feed.waterfrontSchedule.mode, 'regular-cruise');
  assert.equal(feed.waterfrontSchedule.fireworksTime, null);
  assert.equal(feed.waterfrontSchedule.fireworksCountdownMin, null);
  assert.equal(feed.waterfrontSchedule.nextCruiseTime, '19:30');
  assert.match(feed.waterfrontSchedule.headline.zh, /常态江景游船/);
  assert.doesNotMatch(feed.waterfrontSchedule.headline.zh, /烟花/);
  assert.doesNotMatch(feed.waterfrontSchedule.headline.en, /fireworks/i);
});

test('summer thunderstorm recommends nearby Wuyi/Huangxing metro shelter and flags waterfront weather hold', () => {
  const feed = buildChangshaLifeFeed({ hour: 16.5, weather: 'thunderstorm', district: 'wuyi', dayOfWeek: 6 });

  assert.equal(feed.meta.weather, 'storm');
  assert.match(feed.comfort.travelTip.zh, /雨势偏大.*五一广场或黄兴广场就近进地铁/);
  assert.match(feed.comfort.travelTip.en, /Wuyi Square or Huangxing Square Metro/i);
  assert.equal(feed.waterfrontSchedule.mode, 'weather-hold');
  assert.equal(feed.waterfrontSchedule.weatherAdvisory, true);
  assert.equal(feed.waterfrontSchedule.fireworksCountdownMin, null);
});

test('late-night feed highlights Pozi Street and Dongguashan night market energy', () => {
  const feed = buildChangshaLifeFeed({ hour: 23.4, weather: 'clear', district: 'nanmenkou', dayOfWeek: 5 });

  assert.equal(feed.comfort.timeSlot, 'late-night');
  assert.match(feed.comfort.summary.zh, /坡子街\/冬瓜山夜宵正旺/);
  assert.match(feed.comfort.travelTip.zh, /共享电驴|蓝的/);
  assert.equal(feed.waterfrontSchedule.mode, 'ended');
});

test('local word-of-mouth entries use 1:1 real Changsha prices and adapt to district and peak hours', () => {
  const wuyiEvening = buildChangshaLifeFeed({ hour: 19.05, weather: 'clear', district: 'wuyi', dayOfWeek: 6 });
  const nanmenkouLunch = buildChangshaLifeFeed({ hour: 12.2, weather: 'clear', district: 'nanmenkou', dayOfWeek: 2 });
  const nanmenkouStorm = buildChangshaLifeFeed({ hour: 12.2, weather: 'storm', district: 'nanmenkou', dayOfWeek: 2 });

  assert.equal(wuyiEvening.localWordOfMouth.length, 3);
  const chayan = wuyiEvening.localWordOfMouth.find(item => item.id === 'wuyi-chayan-youlan');
  assert.ok(chayan, 'expected Chayan Orchid Latte in Wuyi feed');
  assert.equal(chayan.priceYuan, 17);
  assert.equal(chayan.waitMinutes, 6);
  assert.match(chayan.line.zh, /五一广场茶颜幽兰拿铁 ¥17/);

  const noodle = nanmenkouLunch.localWordOfMouth.find(item => item.id === 'nanmenkou-beef-flat-noodle');
  assert.ok(noodle, 'expected Nanmenkou wok-fried chili pork flat noodles');
  assert.equal(noodle.priceYuan, 14);
  assert.match(noodle.line.zh, /¥14.*免费酸豆角剁椒管够/);

  const stormNoodle = nanmenkouStorm.localWordOfMouth.find(item => item.id === 'nanmenkou-beef-flat-noodle');
  assert.ok(stormNoodle && stormNoodle.waitMinutes < noodle.waitMinutes, 'storm shortens outdoor queue');
});

test('transit arrivals model peak, regular, late-evening and closed Changsha metro/bus/maglev schedules', () => {
  const peak = estimateNearbyTransitArrivals({ hour: 8.3, district: 'wuyi', weather: 'clear' });
  assert.equal(peak.period, 'peak');
  assert.equal(peak.allRailClosed, false);
  assert.equal(peak.fallbackAdvice, null);
  for (const line of peak.metro) {
    assert.equal(line.inService, true);
    assert.ok(line.headwayMin >= 3 && line.headwayMin <= 4);
    assert.ok(line.nextArrivalMin >= 1 && line.nextArrivalMin <= line.headwayMin);
    assert.equal(line.baseFareYuan, 2);
  }
  assert.equal(peak.bus[0].baseFareYuan, 2);
  assert.equal(peak.maglev.inService, true);
  assert.equal(peak.maglev.baseFareYuan, 10);
  assert.equal(peak.maglev.fullFareYuan, 20);

  const rainyPeak = estimateNearbyTransitArrivals({ hour: 8.3, district: 'wuyi', weather: 'rain' });
  assert.ok(rainyPeak.bus[0].headwayMin > peak.bus[0].headwayMin, 'rain slows surface buses');
  assert.equal(rainyPeak.metro[0].headwayMin, peak.metro[0].headwayMin, 'metro headway stays unaffected by rain');

  const late = estimateNearbyTransitArrivals({ hour: 22.2, district: 'wuyi', weather: 'clear' });
  assert.equal(late.period, 'late-service');
  for (const line of late.metro) {
    assert.equal(line.inService, true);
    assert.ok(line.headwayMin >= 7 && line.headwayMin <= 8);
    assert.match(line.statusText.zh, /收班前/);
  }

  const closed = estimateNearbyTransitArrivals({ hour: 23.4, district: 'wuyi', weather: 'clear' });
  assert.equal(closed.period, 'closed');
  assert.equal(closed.allRailClosed, true);
  assert.ok(closed.fallbackAdvice);
  assert.match(closed.fallbackAdvice.zh, /共享电驴.*蓝的/);
  for (const line of closed.metro) {
    assert.equal(line.inService, false);
    assert.equal(line.nextArrivalMin, null);
    assert.match(line.statusText.zh, /已收班.*共享电驴或打车/);
  }
  assert.equal(closed.bus[0].inService, false);
  assert.equal(closed.maglev.inService, false);
});

test('both functions handle empty, null, NaN and out-of-range inputs deterministically without throwing', () => {
  const defaultFeed = buildChangshaLifeFeed();
  const nullFeed = buildChangshaLifeFeed(null);
  const nanFeed = buildChangshaLifeFeed({ hour: Number.NaN, weather: null, district: 'unknown-place', dayOfWeek: Number.NaN });
  assert.deepEqual(defaultFeed, nullFeed);
  assert.deepEqual(defaultFeed, nanFeed);
  assert.equal(defaultFeed.meta.hour, 12);
  assert.equal(defaultFeed.meta.district, 'wuyi');
  assert.equal(defaultFeed.meta.weather, 'clear');
  assert.equal(defaultFeed.meta.dayOfWeek, 6);

  const wrappedHour = buildChangshaLifeFeed({ hour: -4.95, dayOfWeek: 13 });
  assert.equal(wrappedHour.meta.hour, 19.05);
  assert.equal(wrappedHour.meta.dayOfWeek, 6);

  const defaultTransit = estimateNearbyTransitArrivals();
  const badTransit = estimateNearbyTransitArrivals({ hour: Number.POSITIVE_INFINITY, district: 42, weather: undefined });
  assert.deepEqual(defaultTransit, badTransit);
  assert.equal(defaultTransit.hour, 12);
  assert.equal(defaultTransit.district, 'wuyi');
  assert.ok(defaultTransit.services.length >= 4);
});

test('product constitution red line: zero tourist check-in, postcard, stamp or quest copy anywhere', () => {
  const districts = ['wuyi', 'nanmenkou', 'pozi', 'xiangjiang', 'juzizhou', 'yuelu'];
  const weathers = ['clear', 'overcast', 'rain', 'storm', 'fog'];
  const hours = [1.5, 8.2, 12.5, 19.05, 20.6, 22.3, 23.5];
  const days = [0, 3, 6];

  for (const district of districts) {
    for (const weather of weathers) {
      for (const hour of hours) {
        const transit = estimateNearbyTransitArrivals({ hour, district, weather });
        const transitStrings = collectStrings(transit);
        for (const text of transitStrings) {
          for (const word of FORBIDDEN_ZH) assert.equal(text.includes(word), false, `forbidden zh "${word}" in: ${text}`);
          const lower = text.toLowerCase();
          for (const word of FORBIDDEN_EN) assert.equal(lower.includes(word), false, `forbidden en "${word}" in: ${text}`);
        }
        for (const dayOfWeek of days) {
          const feed = buildChangshaLifeFeed({ hour, weather, district, dayOfWeek });
          const feedStrings = collectStrings(feed);
          for (const text of feedStrings) {
            for (const word of FORBIDDEN_ZH) assert.equal(text.includes(word), false, `forbidden zh "${word}" in: ${text}`);
            const lower = text.toLowerCase();
            for (const word of FORBIDDEN_EN) assert.equal(lower.includes(word), false, `forbidden en "${word}" in: ${text}`);
          }
        }
      }
    }
  }
});
