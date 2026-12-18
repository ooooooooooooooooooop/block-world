import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { createPrecinctLifeBridge } from '../src/precinct-life-bridge.mjs';
import { getCampusPrecinct } from '../src/campus-precincts.mjs';
import { HOSPITAL_PRECINCTS } from '../src/hospital-precincts.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bridgeSourcePath = path.resolve(__dirname, '../src/precinct-life-bridge.mjs');

const DUFU_PAVILION_POS = { x: -3578.444, y: 35.3, z: 1283.013 };

function countPointLights(root) {
  let count = 0;
  if (!root || typeof root.traverse !== 'function') return count;
  root.traverse((obj) => {
    if (obj?.isPointLight || obj?.type === 'PointLight') {
      count += 1;
    }
  });
  return count;
}

test('杜甫江阁初始位置远距零挂载、零几何构建与零 PointLight', () => {
  const parent = new THREE.Group();
  const bridge = createPrecinctLifeBridge({
    THREE,
    parent,
    loadRadiusM: 450,
    unloadRadiusM: 650,
  });

  assert.deepEqual(bridge.getMountedPrecinctIds(), []);
  assert.equal(parent.children.length, 0);

  const res = bridge.update(DUFU_PAVILION_POS);
  assert.equal(res.ok, true);
  assert.equal(res.mountedCount, 0);
  assert.deepEqual(res.mountedIds, []);
  assert.equal(parent.children.length, 0);
  assert.ok(res.nearestPrecinct);
  assert.ok(res.nearestPrecinct.distanceMeters > 450);
  assert.equal(countPointLights(parent), 0);

  bridge.dispose();
});

test('走近岳麓山高校片区按需挂载、提供投篮/400m跑/食堂/校内店互动并滞回卸载释放', () => {
  const hunnu = getCampusPrecinct('yuelu-hunnu');
  assert.ok(hunnu);

  const parent = new THREE.Group();
  const bridge = createPrecinctLifeBridge({
    THREE,
    parent,
    loadRadiusM: 450,
    unloadRadiusM: 650,
    sampleGroundY: () => 12.5,
  });

  // 1. 走近湖南师大片区（<= 450m）触发挂载
  const nearRes = bridge.update({
    x: hunnu.anchorWorld.x + 20,
    z: hunnu.anchorWorld.z + 20,
  });
  assert.equal(nearRes.ok, true);
  assert.ok(nearRes.mountedIds.includes('yuelu-hunnu'));
  assert.equal(nearRes.nearestPrecinct.id, 'yuelu-hunnu');
  assert.equal(nearRes.nearestPrecinct.kind, 'campus');
  assert.equal(nearRes.nearestPrecinct.mounted, true);
  assert.equal(nearRes.nearestPrecinct.interactable, true);

  const actionIds = nearRes.nearestPrecinct.actions.map(a => a.id);
  assert.ok(actionIds.includes('basketball-shootout'));
  assert.ok(actionIds.includes('track-400m'));
  assert.ok(actionIds.includes('campus-canteen'));
  assert.ok(actionIds.includes('campus-shop'));
  assert.equal(parent.children.length, 1);
  assert.equal(countPointLights(parent), 0);

  // 2. 投篮与 400m 跑互动（零前置解锁、无拍照绑定）
  const shot = bridge.shootBasketball({
    power: 0.632,
    arcDeg: 47,
    distanceM: 4.6,
    streak: 0,
    seed: 7,
  });
  assert.equal(shot.ok, true);
  assert.equal(shot.freeToPlay, true);
  assert.equal(shot.requiresPhoto, false);

  const settled = bridge.shootBasketball({
    shots: [shot, shot],
    settlementId: 'bridge-bb-1',
  });
  assert.equal(settled.ok, true);
  assert.equal(settled.completedActivity.freeToPlay, true);

  const run = bridge.runTrack400m({
    durationSeconds: 78,
    laps: 1,
    settlementId: 'bridge-run-1',
  });
  assert.equal(run.ok, true);
  assert.equal(run.completedActivity.totalMeters, 400);
  assert.equal(run.completedActivity.freeToPlay, true);
  assert.equal(run.completedActivity.requiresUnlock, false);
  assert.equal(run.completedActivity.requiresPhoto, false);

  // 3. 滞回区间（450m < 550m <= 650m）保持挂载不抖动
  const hysteresisRes = bridge.update({
    x: hunnu.anchorWorld.x + 550,
    z: hunnu.anchorWorld.z,
  });
  assert.equal(hysteresisRes.ok, true);
  assert.ok(hysteresisRes.mountedIds.includes('yuelu-hunnu'));
  assert.equal(parent.children.length, 1);

  // 4. 走远超过 unloadRadiusM（700m > 650m）自动卸载并清理 parent
  const farRes = bridge.update({
    x: hunnu.anchorWorld.x + 700,
    z: hunnu.anchorWorld.z,
  });
  assert.equal(farRes.ok, true);
  assert.equal(farRes.mountedIds.includes('yuelu-hunnu'), false);
  assert.equal(parent.children.length, 0);

  bridge.dispose();
});

test('走近医院片区按需挂载并支持 1:1 便民补给与免费体验，走远后卸载', () => {
  const hospital = HOSPITAL_PRECINCTS.find(h => h.id === 'wuyi-stomatological-hospital');
  assert.ok(hospital);

  const parent = new THREE.Group();
  const bridge = createPrecinctLifeBridge({
    THREE,
    parent,
    loadRadiusM: 450,
    unloadRadiusM: 650,
    sampleGroundY: () => 5.0,
  });

  const nearRes = bridge.update({
    x: hospital.center.x + 15,
    z: hospital.center.z + 15,
  });
  assert.equal(nearRes.ok, true);
  assert.ok(nearRes.mountedIds.includes(hospital.id));
  assert.equal(nearRes.nearestPrecinct.id, hospital.id);
  assert.equal(nearRes.nearestPrecinct.kind, 'hospital');
  assert.equal(nearRes.nearestPrecinct.interactable, true);
  assert.equal(parent.children.length, nearRes.mountedIds.length);
  const mountedHospitalRoot = parent.children.find(
    c => c.name === `hospital-precinct-${hospital.id}`,
  );
  assert.ok(mountedHospitalRoot);
  assert.equal(mountedHospitalRoot.position.y, 5.0);
  assert.equal(countPointLights(parent), 0);

  // 1:1 现实物价便民补给
  const quote = bridge.quoteHospitalSupply({
    itemId: 'electrolyte-water',
    quantity: 2,
    balance: 50,
  });
  assert.equal(quote.ok, true);
  assert.equal(quote.totalPriceYuan, 12);
  assert.equal(quote.remainingBalance, 38);
  assert.equal(quote.healthPenalty, 0);
  assert.equal(quote.requiresUnlock, false);

  // 免费便民体验（量血压 & 轮椅体验）
  const bp = bridge.triggerHospitalExperience({
    experienceId: 'blood-pressure-check',
    seed: 12,
  });
  assert.equal(bp.ok, true);
  assert.equal(bp.priceYuan, 0);
  assert.equal(bp.healthPenalty, 0);
  assert.ok(bp.reading.systolicMmHg > 0);

  const wc = bridge.triggerHospitalExperience({
    experienceId: 'wheelchair-stroll',
  });
  assert.equal(wc.ok, true);
  assert.equal(wc.priceYuan, 0);
  assert.equal(wc.healthPenalty, 0);

  // 走远至杜甫江阁，自动卸载
  const farRes = bridge.update(DUFU_PAVILION_POS);
  assert.equal(farRes.ok, true);
  assert.equal(farRes.mountedCount, 0);
  assert.equal(parent.children.length, 0);

  bridge.dispose();
});

test('非法入参防御、幂等 dispose 及 0 PointLight / 0 requestAnimationFrame 源码红线', () => {
  const source = fs.readFileSync(bridgeSourcePath, 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, '源码严禁出现 PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, '源码严禁出现 requestAnimationFrame');

  const parent = new THREE.Group();
  const bridge = createPrecinctLifeBridge({ THREE, parent });

  assert.equal(bridge.update(null).ok, false);
  assert.equal(bridge.update({ x: Number.NaN, z: 0 }).ok, false);
  assert.equal(bridge.shootBasketball(null).ok, false);
  assert.equal(bridge.runTrack400m(null).ok, false);
  assert.equal(bridge.quoteHospitalSupply(null).ok, false);
  assert.equal(bridge.triggerHospitalExperience(null).ok, false);

  // 挂载一个医院片区后再整体 dispose
  const xj = HOSPITAL_PRECINCTS.find(h => h.id === 'xiangjiang-general-hospital');
  bridge.update({ x: xj.center.x, z: xj.center.z });
  assert.equal(bridge.getMountedPrecinctIds().includes(xj.id), true);
  assert.equal(parent.children.length, bridge.getMountedPrecinctIds().length);

  bridge.dispose();
  bridge.dispose(); // 幂等
  assert.equal(bridge.disposed, true);
  assert.deepEqual(bridge.getMountedPrecinctIds(), []);
  assert.equal(parent.children.length, 0);
  assert.equal(bridge.update({ x: xj.center.x, z: xj.center.z }).reason, 'disposed');
});
