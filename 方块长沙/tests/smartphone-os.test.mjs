import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getPhoneModel, PHONE_CATALOG } from '../src/phone-catalog.mjs';
import { createSmartphoneOS, PHONE_APPS } from '../src/smartphone-os.mjs';

const nowMs = Date.UTC(2026, 11, 14, 16, 5);
const appIds = [
  'shared-ride', 'taxi', 'car-dealer', 'delivery', 'wallet', 'garage',
  'map', 'friends', 'bag', 'album', 'settings',
];

test('six frozen models have exact prices and distinct use cases', () => {
  const models = Object.values(PHONE_CATALOG);
  assert.deepEqual(models.map(({ id, price, axis }) => [id, price, axis]), [
    ['starter-basic', 0, 'starter'],
    ['pixel-mini', 1999, 'compact'],
    ['outdoor-rugged', 2699, 'rugged'],
    ['photo-ultra', 5999, 'camera'],
    ['sleek-titanium', 7999, 'minimal'],
    ['fold-pro', 9999, 'foldable'],
  ]);
  assert.ok(Object.isFrozen(PHONE_CATALOG));
  for (const phone of models) {
    assert.equal(getPhoneModel(phone.id), phone);
    assert.ok(phone.name && phone.frameStyle && phone.screenShape);
    assert.ok(Object.isFrozen(phone));
    assert.ok(Object.isFrozen(phone.cameraFilters));
    assert.ok(Object.isFrozen(phone.wallpapers) && phone.wallpapers.length);
  }
  assert.equal(new Set(models.map(phone => phone.frameStyle)).size, models.length);
  assert.equal(PHONE_CATALOG['pixel-mini'].oneHanded, true);
  assert.equal(PHONE_CATALOG['outdoor-rugged'].waterResistant, true);
  assert.equal(PHONE_CATALOG['photo-ultra'].largeSensor, true);
  assert.equal(PHONE_CATALOG['photo-ultra'].periscopeTelephoto, true);
  assert.deepEqual(models.filter(phone => phone.cameraFilters.includes('night')).map(phone => phone.id), ['photo-ultra']);
  assert.deepEqual(models.filter(phone => phone.supportsSplitView).map(phone => phone.id), ['fold-pro']);
  assert.deepEqual(models.filter(phone => phone.statusBarStyle === 'dynamic-pill').map(phone => phone.id), ['sleek-titanium']);
});

test('eleven apps open from home or dock and retain independent scroll and filter state', () => {
  const os = createSmartphoneOS({ nowMs });
  assert.equal(os.getState().expanded, false);
  assert.equal(os.getState().phoneId, 'starter-basic');
  assert.deepEqual(Object.keys(PHONE_APPS), appIds);
  assert.deepEqual(PHONE_APPS['shared-ride'], { id: 'shared-ride', name: '扫车出行' });
  const { home, dock } = os.getState().layout;
  assert.deepEqual([...home, ...dock].sort(), [...appIds].sort());
  for (const [index, id] of appIds.entries()) {
    os.openApp(id);
    os.setAppState(id, { scrollTop: index * 40, filters: { tags: [id] } });
    assert.equal(os.getState().activeAppId, id);
  }
  os.openApp('settings');
  assert.equal(os.getState().navigationStack.length, 11);
  os.collapse();
  assert.equal(os.getState().expanded, false);
  os.expand();
  for (const id of [...appIds].reverse()) {
    assert.equal(os.getState().activeAppId, id);
    assert.deepEqual(os.getAppState(id), {
      scrollTop: appIds.indexOf(id) * 40,
      filters: { tags: [id] },
    });
    os.goBack();
  }
  assert.equal(os.getState().activeAppId, null);
  os.openApp('taxi');
  os.goHome();
  assert.deepEqual(os.getState().navigationStack, []);
  os.openApp('taxi');
  assert.equal(os.getAppState('taxi').scrollTop, 40);
});

test('unfolded Fold Pro can pair map with dealer or delivery and keeps both apps in memory', () => {
  const os = createSmartphoneOS({ nowMs, phoneId: 'photo-ultra' });
  assert.deepEqual(os.getState().phone.cameraFilters, ['original', 'film', 'night']);
  assert.equal(os.setUnfolded(true), false);
  assert.equal(os.openSplitView('map', 'car-dealer'), false);
  os.setAppState('car-dealer', { filters: { stock: 'used' } });
  os.switchPhone('fold-pro');
  assert.deepEqual(os.getState().phone.cameraFilters, ['original']);
  assert.equal(os.openSplitView('map', 'car-dealer'), false);
  assert.equal(os.setUnfolded(true), true);
  assert.equal(os.openSplitView('map', 'car-dealer'), true);
  assert.equal(os.openSplitView('map', 'car-dealer'), true);
  assert.deepEqual(os.getState().splitView, { primaryAppId: 'map', secondaryAppId: 'car-dealer' });
  os.goBack();
  assert.equal(os.getState().splitView, null);
  assert.equal(os.getState().activeAppId, 'map');
  assert.equal(os.openSplitView('map', 'delivery'), true);
  os.openApp('wallet');
  os.goBack();
  assert.equal(os.getState().splitView.secondaryAppId, 'delivery');
  os.openApp('wallet');
  os.switchPhone('sleek-titanium');
  os.goBack();
  assert.equal(os.getState().activeAppId, 'map');
  assert.equal(os.getState().unfolded, false);
  assert.equal(os.getState().splitView, null);
  assert.equal(os.getState().statusBar.style, 'dynamic-pill');
  assert.deepEqual(os.getAppState('car-dealer').filters, { stock: 'used' });
  os.switchPhone('photo-ultra');
  assert.deepEqual(os.getState().phone.cameraFilters, ['original', 'film', 'night']);
});

test('status bar shows Changsha time and the rugged boost is limited to weak reception in context', () => {
  const os = createSmartphoneOS({ nowMs });
  assert.deepEqual(os.getState().statusBar, {
    time: '00:05', weather: 'clear', signalBars: 4, battery: 100, style: 'standard',
  });
  os.updateStatus({ weather: 'rain', battery: 72 });
  assert.equal(os.getState().statusBar.signalBars, 2);
  os.switchPhone('outdoor-rugged');
  assert.equal(os.getState().statusBar.signalBars, 3);
  os.updateStatus({ nowMs: nowMs + 60_000, weather: 'clear', location: 'waterfront' });
  assert.equal(os.getState().statusBar.time, '00:06');
  assert.equal(os.getState().statusBar.battery, 72);
  assert.equal(os.getState().statusBar.signalBars, 3);
  os.updateStatus({ signalBars: 0 });
  assert.equal(os.getState().statusBar.signalBars, 0);
  os.updateStatus({ signalBars: 2, location: 'city' });
  assert.equal(os.getState().statusBar.signalBars, 2);
});

test('notification center supports overlay back, read, app deep link and dismiss', () => {
  const os = createSmartphoneOS({ nowMs });
  os.openApp('garage');
  const id = os.postNotification({ appId: 'delivery', title: '有新跑腿单', body: '附近订单' });
  const latest = os.postNotification({ appId: 'wallet', title: '账本已更新' });
  assert.equal(os.getState().unreadCount, 2);
  assert.deepEqual(os.getState().notifications.map(item => item.id), [latest, id]);
  assert.equal(os.getState().notifications[0].createdAtMs, nowMs);
  os.openNotificationCenter();
  os.goBack();
  assert.equal(os.getState().notificationCenterOpen, false);
  assert.equal(os.getState().activeAppId, 'garage');
  assert.equal(os.markNotificationRead(latest), true);
  os.openNotificationCenter();
  assert.equal(os.openNotification(id), true);
  assert.equal(os.getState().notificationCenterOpen, false);
  assert.equal(os.getState().activeAppId, 'delivery');
  assert.equal(os.getState().unreadCount, 0);
  assert.equal(os.dismissNotification(id), true);
  assert.equal(os.openNotification(id), false);
});

test('invalid IDs leave state intact and app filters are copied across the API boundary', () => {
  const os = createSmartphoneOS({ nowMs });
  const filters = { neighborhoods: ['天心'] };
  os.setAppState('map', { filters });
  filters.neighborhoods.push('岳麓');
  os.getAppState('map').filters.neighborhoods.push('开福');
  assert.deepEqual(os.getAppState('map').filters, { neighborhoods: ['天心'] });
  const before = os.getState();
  assert.throws(() => os.openApp('constructor'), RangeError);
  assert.throws(() => os.switchPhone('toString'), RangeError);
  assert.deepEqual(os.getState(), before);
});

test('the phone engine loads using only its local catalog', () => {
  for (const [file, dependencies] of [
    ['phone-catalog.mjs', []],
    ['smartphone-os.mjs', ['./phone-catalog.mjs']],
  ]) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const imports = [...source.matchAll(/\b(?:from\s+|import\s*\(?\s*)['"]([^'"]+)['"]/g)];
    assert.deepEqual(imports.map(([, specifier]) => specifier), dependencies);
  }
});

test('phone sub-app header includes fixed back button and settings opens on game settings tab', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /class="phone-app-header"[\s\S]*id="phone-back-button"[\s\S]*id="phone-app-title"/);
  const hud = readFileSync(new URL('../src/game-hud.mjs', import.meta.url), 'utf8');
  assert.match(hud, /\$\('phone-back-button'\)\?\.addEventListener\('click'/);
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /listen\(\$\('phone-back-button'\),'click'/);
  assert.match(app, /selectSettingsTab\(phoneOS\.getAppState\('settings'\)\.filters\.tab==='models'\?'models':'game'\)/);
  assert.match(app, /更换手机/);
});

test('welcome loading disables start button, enterWorld shows real stages with retry, and layout avoids overlap/orphan wrap', () => {
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /enteringWorld=true;setWelcomeEntryDisabled\(true\);/);
  assert.match(app, /if\(hasLocalSave\)\{\s*\$\('start-button'\)\.setAttribute\('aria-busy','true'\);/);
  assert.match(app, /setTargetStage\('加载出生街景…','loading…'\)/);
  assert.match(app, /setEnterLoadingStage\(t\('进入世界失败，请重试。'\),\{retry:true,onRetry:session\.started\?enterWorld:onRetry\}\)/);
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /#welcome #start-button:disabled[\s\S]*cursor:not-allowed/);
  assert.match(css, /body\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\) #phone-toggle \{[\s\S]*bottom:max\(28px, calc\(env\(safe-area-inset-bottom\) \+ 20px\)\)/);
  assert.match(css, /\.v7-mobility-primary,[\s\S]*white-space:\s*nowrap/);
});
