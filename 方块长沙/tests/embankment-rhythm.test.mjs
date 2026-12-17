import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createVoxelEmbankmentSkin } from '../src/voxel-embankment.mjs';

const WATER_LEVEL = 28.4;

function sampleWideBank(_x, z) {
  return z >= 0 ? WATER_LEVEL + 2.4 : WATER_LEVEL - 2.4;
}

function isWaterSouth(_x, z) {
  return z < 0;
}

test('WP-G: rhythm props keep <= 4 draw calls, 0 drawCall delta vs baseline, zero lights, zero NaN, and zero raycast hits', () => {
  const baselineSkin = createVoxelEmbankmentSkin({
    bankSegments: [[[0, 0], [450, 0]]],
    sampleGroundY: sampleWideBank,
    isWater: isWaterSouth,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: false,
  });
  const skin = createVoxelEmbankmentSkin({
    bankSegments: [[[0, 0], [450, 0]]],
    sampleGroundY: sampleWideBank,
    isWater: isWaterSouth,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: true,
  });

  try {
    assert.ok(skin.drawCalls > 0 && skin.drawCalls <= 4, `drawCalls must remain <= 4, got ${skin.drawCalls}`);
    assert.equal(skin.drawCalls, baselineSkin.drawCalls, 'rhythm props must add 0 drawCalls');
    assert.equal(skin.drawCalls - baselineSkin.drawCalls, 0);

    let lightCount = 0;
    skin.group.traverse((obj) => {
      if (obj.isLight || obj.isPointLight) lightCount += 1;
      if (obj !== skin.group) {
        assert.ok(obj.isInstancedMesh);
        const arr = obj.instanceMatrix.array;
        for (let i = 0; i < arr.length; i += 1) {
          assert.ok(Number.isFinite(arr[i]), `matrix element ${i} must be finite`);
        }
        if (obj.instanceColor) {
          const col = obj.instanceColor.array;
          for (let i = 0; i < col.length; i += 1) {
            assert.ok(Number.isFinite(col[i]), `color element ${i} must be finite`);
          }
        }
      }
    });
    assert.equal(lightCount, 0, 'must create zero Light instances');

    // Raycast must return 0 hits (non-walkable decorative props)
    skin.group.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    raycaster.set(new THREE.Vector3(20, WATER_LEVEL + 8, 2.5), new THREE.Vector3(0, -1, 0));
    assert.equal(raycaster.intersectObject(skin.group, true).length, 0);

    // All 6 prop categories generated on 450m wide promenade
    const { counts } = skin.rhythm;
    assert.ok(counts.railPost > 0, 'railPost should be generated');
    assert.ok(counts.nodalPost > 0, 'nodalPost (30m) should be generated');
    assert.ok(counts.riverBench > 0, 'riverBench should be generated');
    assert.ok(counts.riverPlanter > 0, 'riverPlanter should be generated');
    assert.ok(counts.lifebuoyPost > 0, 'lifebuoyPost should be generated');
    assert.ok(counts.mooringBollard > 0, 'mooringBollard should be generated');
    assert.ok(counts.infoPost > 0, 'infoPost should be generated');
  } finally {
    baselineSkin.dispose();
    skin.dispose();
    skin.dispose(); // idempotent dispose
    assert.equal(skin.isDisposed(), true);
  }
});

test('WP-G: river-bench spacing distributes in [24, 40]m with jitter and all props sit on inland side of railing', () => {
  const skin = createVoxelEmbankmentSkin({
    bankSegments: [[[0, 0], [450, 0]]],
    sampleGroundY: sampleWideBank,
    isWater: isWaterSouth,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: true,
  });

  try {
    const { placements } = skin.rhythm;
    const benches = placements.filter((p) => p.type === 'river-bench');
    assert.ok(benches.length >= 8, `expected >= 8 benches over 450m, got ${benches.length}`);

    const spacings = [];
    for (let i = 1; i < benches.length; i += 1) {
      const dist = benches[i].globalDist - benches[i - 1].globalDist;
      spacings.push(dist);
      assert.ok(dist >= 24.0 && dist <= 40.0, `bench spacing out of [24, 40]m range: ${dist}`);
    }
    const uniqueRounded = new Set(spacings.map((d) => Math.round(d * 10)));
    assert.ok(uniqueRounded.size > 1, 'bench spacing must exhibit deterministic jitter');

    for (const p of placements) {
      assert.ok(
        p.offset >= p.railingOffset,
        `prop ${p.type} at offset ${p.offset} must not cross seaward of railing ${p.railingOffset}`,
      );
      assert.equal(isWaterSouth(p.x, p.z), false, `prop ${p.type} must never enter water`);
      if (p.type === 'river-bench') {
        assert.ok(
          p.offset - p.railingOffset >= 0.9,
          `river-bench must sit >= 0.9m inland of railing (got ${p.offset - p.railingOffset})`,
        );
      }
    }
  } finally {
    skin.dispose();
  }
});

test('WP-G: determinism, low tier only places rail posts, and narrow (<3.2m) promenade places zero rhythm props', () => {
  const segs = [[[0, 0], [260, 0]]];

  const highA = createVoxelEmbankmentSkin({
    bankSegments: segs,
    sampleGroundY: sampleWideBank,
    isWater: isWaterSouth,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: true,
  });
  const highB = createVoxelEmbankmentSkin({
    bankSegments: segs,
    sampleGroundY: sampleWideBank,
    isWater: isWaterSouth,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: true,
  });
  const lowSkin = createVoxelEmbankmentSkin({
    bankSegments: segs,
    sampleGroundY: sampleWideBank,
    isWater: isWaterSouth,
    waterLevel: WATER_LEVEL,
    qualityTier: 'low',
    enableRhythmProps: true,
  });
  const narrowSkin = createVoxelEmbankmentSkin({
    bankSegments: segs,
    // Land strip is only ~2.0m wide before dropping back into water
    sampleGroundY: (_x, z) => (z >= 0 && z <= 2.2 ? WATER_LEVEL + 1.5 : WATER_LEVEL - 2.0),
    isWater: (_x, z) => z < 0 || z > 2.2,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: true,
  });

  try {
    assert.deepEqual(highA.stats, highB.stats);
    assert.deepEqual(highA.rhythm.counts, highB.rhythm.counts);
    assert.deepEqual(
      Array.from(highA.meshes.stoneSteps.instanceMatrix.array),
      Array.from(highB.meshes.stoneSteps.instanceMatrix.array),
    );

    // Low tier: only rail posts
    assert.ok(lowSkin.rhythm.counts.railPost > 0);
    assert.equal(lowSkin.rhythm.counts.riverBench, 0);
    assert.equal(lowSkin.rhythm.counts.riverPlanter, 0);
    assert.equal(lowSkin.rhythm.counts.lifebuoyPost, 0);
    assert.equal(lowSkin.rhythm.counts.mooringBollard, 0);
    assert.equal(lowSkin.rhythm.counts.infoPost, 0);

    // Narrow promenade (< 3.2m): zero rhythm props
    assert.equal(narrowSkin.rhythm.placements.length, 0);
  } finally {
    highA.dispose();
    highB.dispose();
    lowSkin.dispose();
    narrowSkin.dispose();
  }
});

test('WP-G: skips any prop whose footprint corners enter a local water pocket', () => {
  // Water pocket at z in [3.55, 3.95], x in [10, 60] leaves hasWidePromenade probes (+1.6 / +3.2m) dry
  // while overlapping river-bench / river-planter footprint corners.
  const isPocketWater = (x, z) => z < 0 || (x >= 10 && x <= 60 && z >= 3.55 && z <= 3.95);
  const samplePocketGround = (x, z) => (isPocketWater(x, z) ? WATER_LEVEL - 2.0 : WATER_LEVEL + 2.4);

  const skin = createVoxelEmbankmentSkin({
    bankSegments: [[[0, 0], [100, 0]]],
    sampleGroundY: samplePocketGround,
    isWater: isPocketWater,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: true,
  });

  try {
    const benchesInPocket = skin.rhythm.placements.filter(
      (p) => (p.type === 'river-bench' || p.type === 'river-planter') && p.x >= 9 && p.x <= 61,
    );
    assert.equal(benchesInPocket.length, 0, 'benches/planters overlapping water pocket must be skipped');
  } finally {
    skin.dispose();
  }
});
