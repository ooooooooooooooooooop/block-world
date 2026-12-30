import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PHONE_APPS } from '../src/smartphone-os.mjs';
import {
  buildChangshaLifeFeed,
  estimateNearbyTransitArrivals,
} from '../src/phone-app-features.mjs';

const EXPECTED_PHONE_APP_KEYS = [
  'shared-ride',
  'taxi',
  'car-dealer',
  'delivery',
  'wallet',
  'garage',
  'map',
  'friends',
  'bag',
  'album',
  'settings',
];

test('W6-4 contract: PHONE_APPS stays strictly locked to 11 keys', () => {
  assert.deepEqual(Object.keys(PHONE_APPS), EXPECTED_PHONE_APP_KEYS);
  assert.equal(Object.keys(PHONE_APPS).length, 11);
});

test('W6-4 feed & transit: normal daytime, late-night 23:30 closure, storm/rain, and bilingual zh/en outputs', () => {
  const dayFeed = buildChangshaLifeFeed({ hour: 12.25, weather: 'clear', district: 'wuyi', dayOfWeek: 3 });
  const dayTransit = estimateNearbyTransitArrivals({ hour: 12.25, weather: 'clear', district: 'wuyi' });

  assert.equal(dayFeed.meta.district, 'wuyi');
  assert.equal(dayFeed.meta.timeText, '12:15');
  assert.ok(dayFeed.comfort.summary.zh.length > 0 && dayFeed.comfort.summary.en.length > 0);
  assert.ok(dayFeed.waterfrontSchedule.headline.zh.length > 0 && dayFeed.waterfrontSchedule.headline.en.length > 0);
  assert.ok(dayFeed.localWordOfMouth.length >= 2);
  assert.equal(dayTransit.allRailClosed, false);
  assert.equal(dayTransit.metro.every(m => m.inService), true);
  assert.equal(dayTransit.bus.every(b => b.inService), true);

  // Late-night 23:30 boundary
  const nightFeed = buildChangshaLifeFeed({ hour: 23.5, weather: 'clear', district: 'wuyi', dayOfWeek: 6 });
  const nightTransit = estimateNearbyTransitArrivals({ hour: 23.5, weather: 'clear', district: 'wuyi' });
  assert.equal(nightFeed.comfort.timeSlot, 'late-night');
  assert.equal(nightTransit.period, 'closed');
  assert.equal(nightTransit.allRailClosed, true);
  assert.equal(nightTransit.metro.every(m => m.inService === false), true);
  assert.match(nightTransit.metro[0].statusText.zh, /已收班.*06:30/);
  assert.match(nightTransit.metro[0].statusText.en, /Closed.*06:30/i);
  assert.ok(nightTransit.fallbackAdvice?.zh && nightTransit.fallbackAdvice?.en);

  // Rain & storm weather
  const rainTransit = estimateNearbyTransitArrivals({ hour: 12.25, weather: 'rain', district: 'wuyi' });
  const stormFeed = buildChangshaLifeFeed({ hour: 16.5, weather: 'storm', district: 'wuyi', dayOfWeek: 6 });
  const stormTransit = estimateNearbyTransitArrivals({ hour: 16.5, weather: 'storm', district: 'wuyi' });
  assert.ok(rainTransit.bus[0].headwayMin > dayTransit.bus[0].headwayMin);
  assert.match(rainTransit.bus[0].statusText.zh, /雨雾路况略慢/);
  assert.match(rainTransit.bus[0].statusText.en, /slower in wet\/misty traffic/i);
  assert.equal(stormFeed.waterfrontSchedule.mode, 'weather-hold');
  assert.ok(stormTransit.bus[0].headwayMin > rainTransit.bus[0].headwayMin);
});

test('W6-4 wiring: app.mjs mounts phone life feed on first KeyU open, returnToPhoneHome, and status/locale updates', async () => {
  const appSrc = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const cssSrc = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.match(appSrc, /featuresMod\?\.buildChangshaLifeFeed/);
  assert.match(appSrc, /featuresMod\?\.estimateNearbyTransitArrivals/);
  assert.match(appSrc, /phoneLifeFeedEl\.id='phone-life-feed'/);
  assert.match(appSrc, /home\.insertBefore\(phoneLifeFeedEl,dock\)/);

  // First open via toggle (KeyU) calls syncPhoneLifeFeed(true) (guarded for vm-extracted sandbox)
  assert.match(appSrc, /listen\(toggle,'click',\(\)=>\{[\s\S]*?syncPhoneStatus\(\);\s*syncPhoneApps\(\);\s*if\(typeof syncPhoneLifeFeed==='function'\)syncPhoneLifeFeed\(true\);/);
  // returnToPhoneHome calls syncPhoneLifeFeed(true, true)
  assert.match(appSrc, /const returnToPhoneHome=\(\)=>\{[\s\S]*?syncPhoneApps\(\);\s*syncPhoneLifeFeed\(true,true\);/);
  // Lazy-load fallback via loadGameplayRuntime
  assert.match(appSrc, /loadGameplayRuntime\(\)\.then\(rt=>\{[\s\S]*?syncPhoneLifeFeed\(true\);/);
  // Reactive updates on time/weather/language changes
  assert.match(appSrc, /lifeObserver\.observe\(timeEl/);
  assert.match(appSrc, /lifeObserver\.observe\(weatherEl/);
  assert.match(appSrc, /attributeFilter:\['lang'\]/);

  // CSS rules appended cleanly
  assert.match(cssSrc, /#phone-home \.phone-life-feed\s*\{/);
  assert.match(cssSrc, /#phone-home \.phone-life-card\s*\{/);
  assert.match(cssSrc, /#phone-home \.phone-dock\s*\{\s*flex-shrink:\s*0;/);
});
