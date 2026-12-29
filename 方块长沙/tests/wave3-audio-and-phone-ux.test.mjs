import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { audioPreferences, createCityAudio } from '../src/city-audio.mjs';
import { DRIVER_VEHICLE_ELIGIBILITY, getDriverVehicleEligibility } from '../src/driver-session.mjs';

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

test('W3-1: garage phone return loop and driver order vehicle/dealership guidance are wired in app.mjs', () => {
  // Garage open helper closes phone, attaches phone return, binds overlay Escape back to phone, and focuses #vehicle-picker
  assert.match(appSource, /const openGarageFromPhone=\(\)=>\{/);
  assert.match(appSource, /if\(appId==='garage'\)\{\s*event\.preventDefault\(\);\s*openGarageFromPhone\(\);\s*return;\s*\}/);
  assert.match(appSource, /overlays\.open\('garage-phone-return',\{layer:'modal',element:shopEl,onClose:\(\)=>\{/);
  assert.match(appSource, /heading\.focus\(\{preventScroll:true\}\)/);

  // Driver tab lists real eligible 4-wheel car categories and provides clickable dealership/garage shortcut
  assert.match(appSource, /需驾驶自有或含营运租约的四轮汽车（出租车、经济快车、舒适专车、豪华商务，不含步行与两轮车）后才可接单。/);
  assert.match(appSource, /Drive an owned or commercial-lease 4-wheel car \(Taxi, Economy, Comfort, or Luxury; walking and two-wheelers ineligible\) to accept orders\./);
  assert.match(appSource, /guideBtn\.dataset\.driverGarageGuide='true'/);
  assert.match(appSource, /guideBtn\.onclick=\(\)=>openGarageFromPhone\(\)/);

  // Verify the documented vehicle categories match DRIVER_VEHICLE_ELIGIBILITY
  const allTiers = new Set(Object.values(DRIVER_VEHICLE_ELIGIBILITY).flat());
  assert.deepEqual([...allTiers].sort(), ['comfort', 'economy', 'luxury', 'taxi']);
  assert.equal(getDriverVehicleEligibility('scooter', { kind: 'scooter', source: 'owned', mode: 'owned' }).ok, false);
  assert.equal(getDriverVehicleEligibility('changsha-taxi', { kind: 'changsha-taxi', source: 'owned', mode: 'owned' }).ok, true);
});
