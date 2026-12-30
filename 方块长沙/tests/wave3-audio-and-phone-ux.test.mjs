import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { audioPreferences, createCityAudio } from '../src/city-audio.mjs';
import { DRIVER_VEHICLE_ELIGIBILITY, getDriverVehicleEligibility } from '../src/driver-session.mjs';
import { RENTAL_SHOPS } from '../src/rental-shop.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appSource = fs.readFileSync(path.resolve(__dirname, '../src/app.mjs'), 'utf8');

function extractReadAudioPreferences() {
  const match = appSource.match(
    /const FIRST_VISIT_AUDIO_PREFERENCES=[\s\S]*?function readAudioPreferences\(\)\{[\s\S]*?\n\}/,
  );
  assert.ok(match, 'src/app.mjs must define FIRST_VISIT_AUDIO_PREFERENCES and readAudioPreferences()');
  return (storage) => {
    const context = vm.createContext({ localStorage: storage });
    return vm.runInContext(`${match[0]}; readAudioPreferences();`, context);
  };
}

function extractDealershipNavigator() {
  const match = appSource.match(
    /const findNearestCarDealership=[\s\S]*?const navigateToCarDealership=\(\)=>\{[\s\S]*?\n  \};/,
  );
  assert.ok(match, 'src/app.mjs must define findNearestCarDealership and navigateToCarDealership');
  return (deps) => {
    const context = vm.createContext({
      RENTAL_SHOPS,
      ...deps,
    });
    return vm.runInContext(`${match[0]}; ({ findNearestCarDealership, navigateToCarDealership });`, context);
  };
}

test('W3-1: readAudioPreferences defaults enabled on first visit while preserving explicit mute & malformed fallback', () => {
  const runRead = extractReadAudioPreferences();

  // 1. First visit (no key in localStorage) -> enabled by default
  const firstVisit = runRead({ getItem: () => null });
  assert.deepEqual({ ...firstVisit }, { enabled: true, volume: 0.35, musicVolume: 0.4 });
  assert.deepEqual(audioPreferences(firstVisit), { enabled: true, volume: 0.35, musicVolume: 0.4 });

  // 2. Explicit mute persisted -> strictly preserved
  const explicitMute = runRead({
    getItem: () => JSON.stringify({ enabled: false, volume: 0.35, musicVolume: 0.4 }),
  });
  assert.equal(explicitMute.enabled, false);
  assert.equal(audioPreferences(explicitMute).enabled, false);

  // 3. Explicit custom volume persisted -> preserved
  const customOn = runRead({
    getItem: () => JSON.stringify({ enabled: true, volume: 0.7, musicVolume: 0.25 }),
  });
  assert.deepEqual(audioPreferences(customOn), { enabled: true, volume: 0.7, musicVolume: 0.25 });

  // 4. Malformed JSON or storage error -> safe null fallback (quiet)
  assert.equal(runRead({ getItem: () => '{bad json' }), null);
  assert.equal(audioPreferences(runRead({ getItem: () => '{bad json' })).enabled, false);
  assert.equal(runRead({ getItem: () => 'null' }), null);
  assert.equal(runRead({ getItem: () => { throw new Error('SecurityError'); } }), null);

  // 5. city-audio.mjs contract remains untouched: audioPreferences(null).enabled === false
  assert.deepEqual(audioPreferences(null), { enabled: false, volume: 0.35, musicVolume: 0.4 });
});

test('W3-1: createCityAudio handles autoplay blocked/NotAllowedError without throwing', async () => {
  let resumeCalls = 0;
  const fakeContext = {
    state: 'suspended',
    sampleRate: 44100,
    currentTime: 0,
    destination: {},
    createGain: () => ({ gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} }, connect() { return this; }, disconnect() {} }),
    createBuffer: () => ({ getChannelData: () => new Float32Array(44100 * 16) }),
    createBufferSource: () => ({ buffer: null, loop: false, connect() { return this; }, start() {}, stop() {}, disconnect() {} }),
    createBiquadFilter: () => ({ type: 'lowpass', frequency: { value: 0, setTargetAtTime() {} }, Q: { value: 0 }, connect() { return this; }, disconnect() {} }),
    addEventListener() {},
    removeEventListener() {},
    async resume() {
      resumeCalls++;
      if (resumeCalls === 1) {
        const err = new Error('NotAllowedError');
        err.name = 'NotAllowedError';
        throw err;
      }
      this.state = 'running';
    },
    async suspend() { this.state = 'suspended'; },
    async close() { this.state = 'closed'; },
  };

  const audio = createCityAudio({
    foreground: false,
    preferences: { enabled: true, volume: 0.35, musicVolume: 0.4 },
    contextFactory: () => fakeContext,
    soundscape: false,
  });

  await audio.setActive(true);
  assert.equal(audio.evidence().contextsCreated, 1);
  assert.equal(audio.evidence().ambienceIssue, 'blocked');
  assert.equal(audio.needsUnlock(), true);

  await audio.unlock();
  assert.equal(audio.evidence().contextState, 'running');
  assert.equal(audio.needsUnlock(), false);

  await audio.dispose();
});

test('W3-1: getDriverVehicleEligibility rejects walking, two-wheelers, and standard rentals, and accepts owned 4-wheel cars across all tiers', () => {
  const now = 1_750_000_000_000;

  // 1. Walking / unmounted -> rejected
  assert.equal(getDriverVehicleEligibility(undefined, { kind: undefined, source: 'none', mode: 'none' }, now).ok, false);
  assert.equal(getDriverVehicleEligibility(null, null, now).ok, false);
  assert.equal(getDriverVehicleEligibility('walk', { kind: 'walk', source: 'owned', mode: 'owned' }, now).ok, false);

  // 2. Two-wheelers (owned or shared) -> rejected
  for (const kind of ['shared-bike', 'shared-ebike', 'scooter', 'city-moped', 'motorcycle']) {
    assert.equal(
      getDriverVehicleEligibility(kind, { kind, source: 'owned', mode: 'owned' }, now).ok,
      false,
      `expected two-wheeler ${kind} to be ineligible`,
    );
  }

  // 3. Standard rentals (single-rent / day-rent without commercialUse) -> rejected even for 4-wheel cars
  for (const kind of ['changsha-taxi', 'star-hatch', 'hybrid-sedan', 'luxury-sedan']) {
    for (const mode of ['single-rent', 'day-rent']) {
      assert.equal(
        getDriverVehicleEligibility(kind, {
          kind,
          source: 'rental',
          mode,
          expiresAt: now + 3_600_000,
        }, now).ok,
        false,
        `expected standard ${mode} of ${kind} to be ineligible`,
      );
    }
  }

  // 4. Owned 4-wheel cars across all 4 tiers (taxi, economy, comfort, luxury) -> accepted
  const coveredTiers = new Set();
  for (const [kind, expectedTiers] of Object.entries(DRIVER_VEHICLE_ELIGIBILITY)) {
    const res = getDriverVehicleEligibility(kind, { kind, source: 'owned', mode: 'owned' }, now);
    assert.equal(res.ok, true, `expected owned ${kind} to be eligible`);
    assert.deepEqual([...res.tiers], [...expectedTiers]);
    for (const tier of res.tiers) coveredTiers.add(tier);
  }
  assert.deepEqual([...coveredTiers].sort(), ['comfort', 'economy', 'luxury', 'taxi']);
});

test('W3-1: driver dealership guide routes to nearest 4-wheel car dealership (skipping motorcycle shop) instead of remote shop-panel', () => {
  const buildNav = extractDealershipNavigator();
  const wuyi = RENTAL_SHOPS.find(s => s.id === 'wuyi-rental');
  const xiangjiang = RENTAL_SHOPS.find(s => s.id === 'xiangjiang-rental');
  const taiping = RENTAL_SHOPS.find(s => s.id === 'taiping-rental');
  assert.ok(wuyi && xiangjiang && taiping, 'expected all three RENTAL_SHOPS entries');

  let travelState = { x: taiping.x, z: taiping.z };
  const calls = { clearTimer: 0, shellClose: 0, overlayClosed: [], located: [], shopPanelOpened: 0 };
  const shell = { id: 'smartphone-shell', open: true, close() { this.open = false; calls.shellClose += 1; } };
  const overlays = { close(id) { calls.overlayClosed.push(id); } };
  const { findNearestCarDealership, navigateToCarDealership } = buildNav({
    world: { getTravelState: () => travelState },
    clearSharedRideMeterTimer: () => { calls.clearTimer += 1; },
    shell,
    overlays,
    locateEconomyShop: (target) => { calls.located.push({ ...target }); },
    openGarageFromPhone: () => { calls.shopPanelOpened += 1; },
  });

  // Standing directly at motorcycle-only Taiping shop must still skip taiping-rental
  const fromTaiping = findNearestCarDealership({ x: taiping.x, z: taiping.z });
  assert.notEqual(fromTaiping.id, 'taiping-rental');
  assert.ok(['wuyi-rental', 'xiangjiang-rental'].includes(fromTaiping.id));

  // Standing near Xiangjiang luxury dealership selects xiangjiang-rental
  assert.equal(findNearestCarDealership({ x: xiangjiang.x, z: xiangjiang.z }).id, 'xiangjiang-rental');

  // Standing near Wuyi car dealership selects wuyi-rental
  assert.equal(findNearestCarDealership({ x: wuyi.x, z: wuyi.z }).id, 'wuyi-rental');

  // Missing/invalid position falls back cleanly to first 4-wheel car dealership
  assert.equal(findNearestCarDealership(null).id, 'wuyi-rental');

  // Clicking driver dealership guide closes phone and invokes locateEconomyShop (never remote shop-panel)
  travelState = { x: wuyi.x + 10, z: wuyi.z - 5 };
  const chosen = navigateToCarDealership();
  assert.equal(chosen.id, 'wuyi-rental');
  assert.equal(calls.clearTimer, 1);
  assert.equal(calls.shellClose, 1);
  assert.equal(shell.open, false);
  assert.deepEqual(calls.overlayClosed, ['smartphone-shell']);
  assert.deepEqual(calls.located, [{ id: wuyi.anchorId, name: wuyi.name }]);
  assert.equal(calls.shopPanelOpened, 0);
});

test('W3-1: garage phone return loop and honest driver guidance copy are wired in app.mjs', () => {
  // Garage open helper closes phone, attaches phone return, binds overlay Escape back to phone, and focuses #vehicle-picker
  assert.match(appSource, /const openGarageFromPhone=\(\)=>\{/);
  assert.match(appSource, /if\(appId==='garage'\)\{\s*event\.preventDefault\(\);\s*openGarageFromPhone\(\);\s*return;\s*\}/);
  assert.match(appSource, /overlays\.open\('garage-phone-return',\{layer:'modal',element:shopEl,onClose:\(\)=>\{/);
  assert.match(appSource, /heading\.focus\(\{preventScroll:true\}\)/);

  // Driver tab copy is 100% honest (no nonexistent commercial-lease/rental claim) and binds navigateToCarDealership
  assert.match(appSource, /需驾驶自有四轮汽车（出租车、经济快车、舒适专车、豪华商务；步行、两轮车与普通租车不可接单），请前往实体车行购车。/);
  assert.match(appSource, /Drive an owned 4-wheel car \(Taxi, Economy, Comfort, or Luxury; walking, two-wheelers, and standard rentals are ineligible\)\. Visit a car dealership to buy one\./);
  assert.doesNotMatch(appSource, /含营运租约/);
  assert.doesNotMatch(appSource, /commercial-lease/);
  assert.match(appSource, /guideBtn\.dataset\.driverDealershipGuide='true'/);
  assert.match(appSource, /guideBtn\.onclick=\(\)=>navigateToCarDealership\(\)/);
});
