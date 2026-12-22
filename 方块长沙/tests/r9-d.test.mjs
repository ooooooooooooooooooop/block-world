import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import {
  createStartupScheduler,
  createStartupStages,
} from '../src/startup-scheduler.mjs';
import {
  createBudgetedChunkStreaming,
  fetchChunkBytes,
} from '../src/chunk-streaming.mjs';
import {
  createCityWater,
  BANK_ANCHOR_COUNT,
  XIANGJIANG_BANK_ANCHORS,
} from '../src/city-water.mjs';
import {
  createMemorialLabelAtlas,
  createStreetscapeDetailData,
} from '../src/streetscape-materials.mjs';
import {
  applyPhotoFilter,
  PHOTO_FILTERS,
  UNLOCKABLE_PHOTO_FILTERS,
} from '../src/photo-filters.mjs';

test('WP-D Canvas2D willReadFrequently: 仅高频 getImageData 探针/像素滤镜启用，主上传画布不误加', () => {
  const created = [];
  const createCanvas = () => {
    const record = { options: null };
    created.push(record);
    return {
      width: 0,
      height: 0,
      getContext(type, options) {
        record.type = type;
        record.options = options;
        return {
          font: '',
          textAlign: '',
          textBaseline: '',
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          clearRect() {},
          fillRect() {},
          strokeRect() {},
          fillText() {},
          measureText: () => ({ width: 24 }),
          getImageData: (_x, _y, w, h) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(255),
          }),
        };
      },
    };
  };

  const atlas = createMemorialLabelAtlas(['坡子街', '杜甫江阁'], { createCanvas });
  atlas.texture.dispose();
  assert.equal(created.length, 2, '应仅创建主纹理画布与字形探针画布');
  assert.equal(created[0].options, undefined, '主上传画布不得设置 willReadFrequently');
  assert.deepEqual(created[1].options, { willReadFrequently: true }, '字形探针画布必须设置 willReadFrequently: true');

  const photoRecords = [];
  const doc = {
    createElement() {
      const record = { options: null };
      photoRecords.push(record);
      const canvas = { ownerDocument: doc, width: 0, height: 0 };
      const ctx = {
        filter: 'none',
        fillStyle: '',
        fillRect() {},
        drawImage() {},
        putImageData() {},
        getImageData: (_x, _y, w, h) => ({
          data: new Uint8ClampedArray(Math.max(1, w * h) * 4).map((_, idx) => (idx % 4 === 3 ? 255 : 0)),
        }),
        createRadialGradient: () => ({ addColorStop() {} }),
      };
      canvas.getContext = (type, options) => {
        record.type = type;
        record.options = options;
        return ctx;
      };
      return canvas;
    },
  };
  const source = { ownerDocument: doc, width: 64, height: 64 };
  applyPhotoFilter(source, PHOTO_FILTERS[1].id);
  applyPhotoFilter(source, UNLOCKABLE_PHOTO_FILTERS[0].id);

  assert.equal(photoRecords.length, 3);
  assert.deepEqual(photoRecords[0].options, { willReadFrequently: true }, 'supportsCanvasFilter 1x1 探针需启用 willReadFrequently');
  assert.equal(photoRecords[1].options, undefined, '内置 CSS 滤镜输出画布无 getImageData，不得设置 willReadFrequently');
  assert.deepEqual(photoRecords[2].options, { willReadFrequently: true }, '解锁像素滤镜画布执行 getImageData，需启用 willReadFrequently');
});

test('WP-D streetscape-materials: 细节纹理数据缓存确定且与调用方修改隔离', () => {
  const first = createStreetscapeDetailData(32);
  const snapshot = new Uint8Array(first);
  first.fill(0);
  const second = createStreetscapeDetailData(32);
  assert.deepEqual(second, snapshot);
});

test('WP-D city-water: Z-剪枝选锚点等价、岸线缓存命中/失效与片元早退路径', () => {
  const water = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'high' });
  try {
    // 1. Verify Z-pruned syncOrigin matches full brute-force sort across river & inland viewpoints
    for (const [vx, vz] of [[-3620, 1240], [-4280, 90], [-4860, 6420], [1200, -400]]) {
      water.syncOrigin(0, 0, vx, vz);
      const expected = [...XIANGJIANG_BANK_ANCHORS]
        .sort((a, b) => ((a[0] - vx) ** 2 + (a[1] - vz) ** 2) - ((b[0] - vx) ** 2 + (b[1] - vz) ** 2))
        .slice(0, BANK_ANCHOR_COUNT);
      assert.deepEqual(
        water.uniforms.uBankAnchors.value.map((v) => v.toArray()),
        expected,
        `viewpoint (${vx}, ${vz}) must match exact nearest anchors`,
      );
    }

    // 2. Verify syncSurfaceDetails top-K selection, AABB skip, and cache invalidation
    const nearEntry = {
      group: { visible: true },
      water: [{
        sourceKey: 'river',
        shoreLines: [
          [[10, 0], [10, 20]],
          [[50, 0], [50, 20]],
        ],
      }],
    };
    const farEntry = {
      group: { visible: true },
      water: [{
        sourceKey: 'river',
        shoreLines: [[[5000, 5000], [5020, 5000]]],
      }],
    };
    water.syncSurfaceDetails([farEntry, nearEntry], 0, 10, null, 'river');
    assert.equal(water.uniforms.uSourceBankCount.value, 2);
    assert.deepEqual(water.uniforms.uSourceBanks.value[0].toArray(), [10, 0, 10, 20]);

    // Small movement (<0.5m) with unchanged visible waters hits cache cleanly
    water.syncSurfaceDetails([farEntry, nearEntry], 0.1, 10.1, null, 'river');
    assert.equal(water.uniforms.uSourceBankCount.value, 2);

    // Visibility change immediately invalidates cache even without camera movement
    nearEntry.group.visible = false;
    water.syncSurfaceDetails([farEntry, nearEntry], 0.1, 10.1, null, 'river');
    assert.equal(water.uniforms.uSourceBankCount.value, 0);

    // 3. Verify compiled fragment shader includes daytime early-out & single wViewDist
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    water.material.onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /float wViewDist = length\(wViewVec\);/);
    assert.match(shader.fragmentShader, /if \(uBankStrength <= 0\.001\)/);
    assert.match(shader.fragmentShader, /if \(shoreSq < 0\.04\) break;/);
  } finally {
    water.dispose();
  }
});

test('WP-D chunk-streaming: 转向时优先抢占 prefetch 再抢占 visible，支持中止短路与真实进度快照', async () => {
  // 1. fetchChunkBytes short-circuits immediately when signal is already aborted
  const aborted = new AbortController();
  aborted.abort(new DOMException('stale-prefetch', 'AbortError'));
  await assert.rejects(
    fetchChunkBytes('/should-not-fetch.json', aborted.signal),
    { name: 'AbortError' },
  );

  // 2. cancelStale reclaims prefetch before visible when forward 'near' chunks are waiting
  let now = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => now });
  const resolvers = new Map();
  const abortedKeys = [];
  const priorities = new Map([
    ['0_1', 'prefetch'],
    ['1_0', 'visible'],
    ['-1_0', 'near'],
  ]);
  const streaming = createBudgetedChunkStreaming({
    scheduler,
    useWorker: false,
    maxBackgroundChunks: 2,
    sources: { '0_1': 'u1', '1_0': 'u2', '-1_0': 'u3' },
    keep: () => true,
    priority: (key) => priorities.get(key) ?? 'prefetch',
    fetchChunk: (source, signal) => new Promise((resolve, reject) => {
      const key = source === 'u1' ? '0_1' : source === 'u2' ? '1_0' : '-1_0';
      const onAbort = () => {
        abortedKeys.push(key);
        reject(new DOMException('aborted', 'AbortError'));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      resolvers.set(key, resolve);
    }),
  });

  const p1 = streaming.request('0_1');
  const p2 = streaming.request('1_0');
  scheduler.beginFrame(0);
  scheduler.drainBudget('chunks');
  const p3 = streaming.request('-1_0');

  const progressBefore = streaming.getProgress();
  assert.equal(progressBefore.pending, 3);
  assert.equal(progressBefore.active, 2);
  assert.equal(progressBefore.urgentPending, 1);
  assert.equal(progressBefore.backgroundPending, 2);

  streaming.cancelStale();
  assert.deepEqual(abortedKeys, ['0_1'], '应优先取消 prefetch 槽位而不是 visible');
  assert.equal(await p1, null);

  // Clean up remaining pending requests
  streaming.dispose();
  await Promise.allSettled([p2, p3]);
});

test('WP-D startup-scheduler: 向 WP-C 提供真实阶段进度快照、订阅与失败可恢复重入', async () => {
  const callbacks = [];
  const marks = [];
  const updates = [];
  let tNow = 100;
  const stages = createStartupStages({
    clock: { mark: (m) => marks.push(m), now: () => tNow },
    idle: (fn) => callbacks.push(fn),
  });
  const unsub = stages.subscribe((snap) => updates.push(snap));

  stages.mark('manifest-ready');
  tNow = 145;
  stages.mark('spawn-ready');
  stages.mark('spawn-ready'); // idempotent

  let attempts = 0;
  stages.enqueue('poi-extra', async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('transient');
  });
  // Duplicate enqueue while queued overwrites cleanly without duplicating keys
  stages.enqueue('poi-extra', async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('transient');
  });

  const beforeWarmup = stages.getProgress();
  assert.deepEqual(beforeWarmup.stages, ['manifest-ready', 'spawn-ready']);
  assert.equal(beforeWarmup.currentStage, 'spawn-ready');
  assert.equal(beforeWarmup.stageTimestamps['manifest-ready'], 100);
  assert.equal(beforeWarmup.stageTimestamps['spawn-ready'], 145);
  assert.equal(beforeWarmup.warmupAllowed, false);
  assert.deepEqual(beforeWarmup.queuedKeys, ['poi-extra']);

  stages.allowWarmup();
  await callbacks.shift()();
  assert.deepEqual(stages.getProgress().failedKeys, ['poi-extra']);
  assert.equal(stages.getProgress().completedCount, 0);

  // Retry after failure succeeds and moves from failedKeys to completedKeys
  stages.enqueue('poi-extra', async () => { attempts += 1; });
  await callbacks.shift()();
  const afterRetry = stages.getProgress();
  assert.deepEqual(afterRetry.failedKeys, []);
  assert.deepEqual(afterRetry.completedKeys, ['poi-extra']);
  assert.equal(afterRetry.activeKey, null);
  assert.ok(updates.length >= 4);

  unsub();
  const countAfterUnsub = updates.length;
  stages.mark('neighborhood-ready');
  assert.equal(updates.length, countAfterUnsub);

  // Startup scheduler status inspection
  const sched = createStartupScheduler({
    pump: () => 0,
    hasNeighborhoodInflight: () => false,
    currentChunkKey: () => '0_0',
  });
  sched.beginStartup('0_0');
  assert.deepEqual(sched.getStatus(), {
    startupChunk: '0_0',
    firstFrameRendered: false,
    skippedFrames: 0,
    disposed: false,
  });
  sched.markFirstFrameRendered();
  sched.dispose();
  assert.equal(sched.getStatus().disposed, true);
});

test('WP-D 架构边界检查: 白名单源码不新增 PointLight 或 requestAnimationFrame', () => {
  const files = [
    '../src/startup-scheduler.mjs',
    '../src/chunk-streaming.mjs',
    '../src/city-water.mjs',
    '../src/streetscape-materials.mjs',
    '../src/photo-filters.mjs',
  ];
  for (const rel of files) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/new\s+(THREE\.)?PointLight/.test(src), false, `${rel} must not construct PointLight`);
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, `${rel} must not call requestAnimationFrame`);
  }
});
