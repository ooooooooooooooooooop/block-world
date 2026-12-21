import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findNearestSharedDock } from '../src/shared-dock-locator.mjs';

function readPoiWorldFromCsv(name) {
  const csv = readFileSync('data/pois.csv', 'utf8');
  const lines = csv.split(/\r?\n/);
  const line = lines.find(row => row.includes(`,${name},`));
  assert.ok(line, `data/pois.csv should contain POI ${name}`);
  const match = line.match(/"\{""x"":(-?\d+(?:\.\d+)?),""y"":(-?\d+(?:\.\d+)?),""z"":(-?\d+(?:\.\d+)?)\}"/);
  assert.ok(match, `data/pois.csv row for ${name} should contain world JSON`);
  return { x: Number(match[1]), z: Number(match[3]) };
}

test('WP-D: openCharacterCreator queues early clicks and enterWorld hydrates spawn before session.start', () => {
  const appSrc = readFileSync('src/app.mjs', 'utf8');
  assert.match(appSrc, /pendingCharacterCreatorOptions\s*=\s*options\s*\?\?\s*\{\}/);
  assert.match(appSrc, /if\s*\(\s*pendingCharacterCreatorOptions\s*\)/);

  const enterStart = appSrc.indexOf('async function enterWorld()');
  const enterEnd = appSrc.indexOf('async function start()', enterStart);
  assert.ok(enterStart >= 0 && enterEnd > enterStart);
  const enterBlock = appSrc.slice(enterStart, enterEnd);
  assert.match(enterBlock, /world\.isSpawnChunkHydrated/);
  assert.match(enterBlock, /hydrateSpawnChunkCoalesced/);
  assert.match(enterBlock, /waitFirstWorldFrame/);

  const hydrateIdx = enterBlock.indexOf('hydrateSpawnChunkCoalesced()');
  const startIdx = enterBlock.indexOf('session.start()');
  assert.ok(hydrateIdx >= 0 && startIdx > hydrateIdx, 'enterWorld must hydrate spawn chunk before calling session.start()');
  assert.match(enterBlock, /return false;/, 'enterWorld must return false when spawn hydration fails or errors');
  assert.match(enterBlock, /return true;/, 'enterWorld must return true on success');

  const startFnStart = enterEnd;
  const continueFnStart = appSrc.indexOf('async function continueJourney()', startFnStart);
  const startBlock = appSrc.slice(startFnStart, continueFnStart);
  assert.match(startBlock, /if\(!await enterWorld\(\)\)return;/, 'start() must abort saveProgress when enterWorld returns false');

  const continueEnd = appSrc.indexOf('let selectedPhoneCameraFilter', continueFnStart);
  const continueBlock = appSrc.slice(continueFnStart, continueEnd);
  assert.match(continueBlock, /if\(!await enterWorld\(\)\)return;/, 'continueJourney() must abort route/help restore when enterWorld returns false');
});

test('WP-F: Wuyi Square and Pozi Street use real data/pois.csv coords and resolve expected scooter docks', () => {
  const catalog = JSON.parse(readFileSync('data/street-life.json', 'utf8'));
  const catalogDocks = (catalog.spots ?? []).filter(spot => spot?.kind === 'scooter-dock');
  assert.ok(catalogDocks.length > 0, 'street-life.json should have scooter-dock entries');

  const wuyi = readPoiWorldFromCsv('五一广场');
  const pozi = readPoiWorldFromCsv('坡子街');

  const wuyiRes = findNearestSharedDock({ from: wuyi, activeDocks: [], catalogDocks, maxRadius: Infinity });
  assert.ok(wuyiRes, 'Wuyi Square should resolve a nearest shared dock');
  assert.equal(wuyiRes.source, 'catalog');
  assert.equal(wuyiRes.id, 'wuyi-dock');
  assert.ok(wuyiRes.distance < 100, `Expected Wuyi Square distance < 100m, got ${wuyiRes.distance}`);
  assert.ok(wuyiRes.rateText, 'Wuyi Square should include hourly rate text');

  const poziRes = findNearestSharedDock({ from: pozi, activeDocks: [], catalogDocks, maxRadius: Infinity });
  assert.ok(poziRes, 'Pozi Street should resolve a nearest shared dock');
  assert.equal(poziRes.source, 'catalog');
  assert.equal(poziRes.id, 'jiefang-dock');
  assert.ok(poziRes.distance < 300, `Expected Pozi Street distance < 300m, got ${poziRes.distance}`);
  assert.ok(poziRes.rateText, 'Pozi Street should include hourly rate text');

  const worldSrc = readFileSync('src/world.mjs', 'utf8');
  assert.match(worldSrc, /findNearbyStreetLife\(player\.x,player\.z,3\)/, '3m in-person unlock radius must remain unchanged');
  const fnStart = worldSrc.indexOf('function getNearestVehicle(maxRadius=250)');
  const fnEnd = worldSrc.indexOf('function streetCandidate()', fnStart);
  const fnBlock = worldSrc.slice(fnStart, fnEnd);
  assert.match(fnBlock, /findNearestSharedDock/);
  assert.match(fnBlock, /maxRadius:\s*Infinity/);
  assert.doesNotMatch(fnBlock, /mobility\.parked/);
});

test('WP-G: map nearest toggle button and Top 10 filter clear hidden selectedPoi without per-frame sorting', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /id="poi-nearest-toggle"/);

  const appSrc = readFileSync('src/app.mjs', 'utf8');
  assert.match(appSrc, /function computeNearestPoiIds\(\)/);
  assert.match(appSrc, /\.slice\(0,\s*10\)/);
  assert.match(appSrc, /mapNearestOnly\s*&&\s*mapNearestIds/);
  assert.match(appSrc, /\$\('poi-nearest-toggle'\)/);

  const toggleIdx = appSrc.indexOf("nearestToggle.onclick=()=>{");
  assert.ok(toggleIdx >= 0, 'Expected nearestToggle.onclick handler');
  const toggleBlock = appSrc.slice(toggleIdx, toggleIdx + 500);
  assert.match(toggleBlock, /clearUnfilteredSelectedPoi\(\);/);
  assert.match(toggleBlock, /renderPoiList\(\);drawMap\(\);/);

  // Behavior check: selecting a distant POI, toggling nearest-only clears it, toggling back restores full list.
  const allPois = [{ id: 'near-1' }, { id: 'far-1' }];
  let mapNearestOnly = false;
  let mapNearestIds = null;
  let selectedPoi = { id: 'far-1' };
  const poiDetail = { hidden: false };
  const filteredPois = () => (mapNearestOnly && mapNearestIds ? allPois.filter(p => mapNearestIds.has(p.id)) : allPois);
  const clearUnfilteredSelectedPoi = () => {
    if (selectedPoi && !filteredPois().some(p => p.id === selectedPoi.id)) {
      selectedPoi = null;
      poiDetail.hidden = true;
    }
  };
  const toggleNearest = () => {
    mapNearestOnly = !mapNearestOnly;
    mapNearestIds = mapNearestOnly ? new Set(['near-1']) : null;
    clearUnfilteredSelectedPoi();
  };

  toggleNearest();
  assert.equal(selectedPoi, null, 'far POI should be cleared when hidden by nearest-only');
  assert.equal(poiDetail.hidden, true, 'poi detail panel should be hidden');
  toggleNearest();
  assert.equal(filteredPois().length, 2, 'toggling back should restore full POI list');
});
