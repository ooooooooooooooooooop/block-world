import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  applyCameraFilterToImageData, compareVehicles, getAvailableCameraFilters, resolveSplitViewState,
} from '../src/phone-app-features.mjs';
import { PHONE_CATALOG } from '../src/phone-catalog.mjs';
import { createSmartphoneOS } from '../src/smartphone-os.mjs';
import { VEHICLE_CATALOG } from '../src/vehicle-contract.mjs';

test('supercar versus luxury sedan preserves catalog prices, speed and road feel', () => {
  const { ok, a, b, metrics } = compareVehicles('supercar', 'luxury-sedan');
  assert.equal(ok, true);
  assert.deepEqual([a.priceYuan, b.priceYuan], [2980000, 962600]);
  assert.deepEqual([a.dayRentYuan, b.dayRentYuan], [3200, 1280]);
  assert.deepEqual(metrics.topSpeedKmh, { a:325, b:250, delta:75, winner:'a' });
  assert.deepEqual(metrics.priceYuan, { a:2980000, b:962600, delta:2017400, winner:'b' });
  assert.deepEqual(metrics.suspensionComfort, { a:.23, b:.98, delta:-.75, winner:'b' });
  assert.deepEqual(metrics.cabinIsolation, { a:.41, b:.98, delta:-.57, winner:'b' });
  assert.deepEqual(metrics.passengerComfort, { a:.34, b:.99, delta:-.65, winner:'b' });
  assert.equal(a.driveFeel.steeringModel, 'ackermann');
  assert.equal(metrics.accelerationMps2.winner, 'a');
  assert.equal(metrics.turningRadiusMeters.winner, 'b');
  assert.equal(a.shopName, '湘江风光带名车馆');
  assert.equal(b.shopName, a.shopName);
});

test('blue taxi versus luxury SUV resolves real shops, seats and cargo', () => {
  const { a, b, metrics } = compareVehicles('blue-taxi', 'luxury-suv');
  assert.equal(a.kind, 'changsha-taxi');
  assert.deepEqual([a.shopId, b.shopId], ['wuyi-rental', 'xiangjiang-rental']);
  assert.deepEqual([a.shopName, b.shopName], ['五一广场车行', '湘江风光带名车馆']);
  assert.deepEqual([a.powertrain, b.powertrain], ['electric', 'hybrid']);
  assert.deepEqual([a.topSpeedKmh, b.topSpeedKmh], [150, 180]);
  assert.deepEqual([a.priceYuan, b.priceYuan], [88000, 429800]);
  assert.deepEqual(metrics.seats, { a:5, b:6, delta:-1, winner:'b' });
  assert.deepEqual(metrics.cargoSlots, { a:3, b:6, delta:-3, winner:'b' });
  assert.deepEqual(metrics.cargoWeightKg, { a:90, b:220, delta:-130, winner:'b' });
});

test('all catalog vehicles compare, including ties, and invalid keys are rejected', () => {
  assert.equal(Object.keys(VEHICLE_CATALOG).length, 24);
  for (const id of Object.keys(VEHICLE_CATALOG)) {
    const comparison = compareVehicles(id, id);
    assert.equal(comparison.ok, true);
    for (const row of Object.values(comparison.metrics)) {
      assert.equal(row.delta, 0);
      assert.equal(row.winner, 'tie');
    }
  }
  assert.equal(compareVehicles('bike', 'bike').a.shopId, null);
  assert.deepEqual(compareVehicles('constructor', 'supercar'), { ok:false, code:'UNKNOWN_VEHICLE' });
});

test('camera capabilities follow the equipped model', () => {
  const expected = {
    'pixel-mini':['natural','retro-pixel'],
    'photo-ultra':['natural','changsha-film','xiangjiang-night','telephoto-crisp'],
  };
  for (const id of [...Object.keys(PHONE_CATALOG), 'basic', 'unknown']) {
    assert.deepEqual(getAvailableCameraFilters(id), expected[id] ?? ['natural']);
  }
});

const image = (width, height, colors) => ({
  width, height, data:Uint8ClampedArray.from(colors.flat()),
});

test('natural preserves the exact frame while retro pixels share a quantized RGB palette entry', () => {
  const original = [[252, 10, 30, 255], [255, 100, 60, 128], [70, 40, 20, 200], [150, 70, 30, 255]];
  const frame = image(2, 2, original);
  assert.equal(applyCameraFilterToImageData(frame, 'natural'), frame);
  assert.deepEqual([...frame.data], original.flat());
  applyCameraFilterToImageData(frame, 'retro-pixel');
  assert.deepEqual([...frame.data], original.flatMap((rgba) => [147, 74, 95, rgba[3]]));
});

test('film, night and telephoto produce distinct deterministic pixels and preserve alpha', () => {
  const colors = Array.from({ length:25 }, (_,i)=> i%5 < 2 ? [42, 32, 27, i*10] : [210, 167, 123, i*10]);
  const results = {};
  for (const id of ['changsha-film','xiangjiang-night','telephoto-crisp']) {
    const frame = image(5, 5, colors);
    const second = image(5, 5, colors);
    applyCameraFilterToImageData(frame, id);
    applyCameraFilterToImageData(second, id);
    assert.notDeepEqual([...frame.data], colors.flat());
    assert.deepEqual(frame.data, second.data);
    assert.deepEqual([...frame.data].filter((_,i)=>i%4===3), colors.map(color=>color[3]));
    assert.ok(frame.data.every(value=>value>=0&&value<=255));
    results[id] = frame.data;
  }
  const film = results['changsha-film'], night = results['xiangjiang-night'], tele = results['telephoto-crisp'];
  assert.ok(film[0]>film[2]);
  assert.ok(film[4*10]>film[0], 'darkens the corner versus the same color along the side');
  assert.ok(night[2]>colors[0][2] && night[0]>colors[0][0]);
  assert.ok(tele[4]<colors[1][0] && tele[8]>colors[2][0], 'sharpens both sides of an edge');
  assert.equal(tele[0], colors[0][0], 'flat pixels keep their original level');
});

test('the album capture adapter encodes filtered Canvas pixels and retains world evidence', async () => {
  const app = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const start = app.indexOf('const processedCaptureEvidence=');
  const end = app.indexOf('const {initDb,restoreAlbumProgress', start);
  assert.ok(start >= 0 && end > start);
  const original = new Blob(['raw'], {type:'image/png'});
  const evidence = { visibleSubjects:[], filter:'none' };
  const frame = image(2, 2, [[150,80,40,255],[150,90,42,255],[145,78,38,255],[160,90,42,255]]);
  const context = { drawImage(){}, getImageData:()=>frame, putImageData(pixels){ assert.equal(pixels,frame); } };
  let filter = 'natural', closed = false, reads = 0;
  const adapter = runInNewContext(app.slice(start,end)+'\nalbumCaptureWorld', {
    world:{capture:async options=>{assert.equal(options.filter,'none');return original;},
      getLastCapture:blob=>{assert.equal(blob,original);return evidence;}},
    createImageBitmap:async ()=>{reads++;return {width:2,height:2,close(){closed=true;}};},
    document:{createElement:()=>({
      getContext:()=>context, toBlob:(encode,type)=>encode(new Blob([frame.data],{type})),
    })},
    currentPhoneCameraFilter:()=>filter,
    applyCameraFilterToImageData,
  });
  assert.equal(await adapter.capture({}),original);
  assert.equal(reads,0);
  filter='retro-pixel';
  const filtered=await adapter.capture({});
  assert.equal(filtered.type,'image/png');
  assert.deepEqual([...new Uint8Array(await filtered.arrayBuffer())],[147,74,95,255,147,74,95,255,147,74,95,255,147,74,95,255]);
  assert.equal(adapter.getLastCapture(filtered),evidence);
  assert.equal(closed,true);
});

test('Fold Pro opens two apps, folds to the primary, and clears split routes on switch', () => {
  const os = createSmartphoneOS({ phoneId:'fold-pro' });
  const resolve = ()=>resolveSplitViewState(os.getState().phoneId,os.getState());
  assert.deepEqual(resolve(),{ ok:true, unfolded:false, splitView:null });
  assert.equal(os.setUnfolded(true),true);
  assert.equal(os.openSplitView('map','map'),false);
  assert.equal(os.openSplitView('map','car-dealer'),true);
  assert.deepEqual(resolve(),{ ok:true, unfolded:true, splitView:{ primaryAppId:'map', secondaryAppId:'car-dealer' } });
  os.openSplitView('map','delivery');
  assert.equal(resolve().splitView.secondaryAppId,'delivery');
  os.setUnfolded(false);
  assert.equal(os.getState().activeAppId,'map');
  assert.equal(resolve().splitView,null);
  os.setUnfolded(true);
  os.openSplitView('map','wallet');
  os.switchPhone('photo-ultra');
  assert.equal(os.getState().unfolded,false);
  assert.equal(os.getState().splitView,null);
  os.goBack();
  assert.equal(os.getState().splitView,null);
  for(const id of ['basic','starter-basic','photo-ultra']){
    assert.deepEqual(resolveSplitViewState(id,{unfolded:true}),{ ok:false, code:'SPLIT_VIEW_UNSUPPORTED' });
  }
});

test('phone feature files add no blur, lights or independent frame loop', async () => {
  const read = relative=>readFile(new URL(relative,import.meta.url),'utf8');
  const [css, app, ...modules] = await Promise.all([
    read('../styles.css'), read('../src/app.mjs'), read('../src/phone-app-features.mjs'),
    read('../src/game-hud.mjs'), read('../src/economy-ui.mjs'),
  ]);
  const blurs = css.match(/backdrop-filter\s*:\s*blur\([^)]*\)/g) ?? [];
  for (const hit of blurs) {
    assert.match(
      hit,
      /^backdrop-filter\s*:\s*blur\(\s*(?:4px|1px|var\(--v7-blur(?:\s*,\s*14px)?\))\)?$/,
      `unexpected backdrop-filter blur in styles.css: ${hit}`,
    );
  }
  for (const source of modules) assert.doesNotMatch(source,/requestAnimationFrame\s*\(/);
  for (const source of [app,...modules]) assert.doesNotMatch(source,/new\s+(?:THREE\.)?PointLight\s*\(/);
});
