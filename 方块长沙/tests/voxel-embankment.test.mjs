import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { sourceBankSegments } from '../src/city-water.mjs';
import {
  createVoxelEmbankmentSkin,
  normalizeBankSegments,
  VOXEL_EMBANKMENT_USER_DATA,
} from '../src/voxel-embankment.mjs';

// Realistic Xiangjiang / Juzizhou bank polylines modeled after shipped shoreLines
// (relation/8727387 east bank & Juzizhou east/west banks around z = -144..+432).
const SAMPLE_SHORE_LINES = [
  // Juzizhou east shore polyline
  [
    [-4050.0, -144.0],
    [-4094.5, 0.0],
    [-4120.4, 144.0],
  ],
  // Xiangjiang east embankment polyline
  [
    [-3622.6, -144.0],
    [-3637.7, 0.0],
    [-3648.6, 144.0],
  ],
];

const WATER_LEVEL = 28.4;

function sampleBankTerrain(x, _z) {
  // Juzizhou island interior lies around x in [-4300, -4050], east bank at x > -3650.
  if (x >= -4300 && x <= -4050) {
    const distFromEastEdge = Math.max(0, -4050 - x);
    return WATER_LEVEL + Math.min(3.4, 0.6 + distFromEastEdge * 0.45);
  }
  if (x >= -3660) {
    const distInland = Math.max(0, x - (-3650));
    return WATER_LEVEL + Math.min(4.2, 0.7 + distInland * 0.5);
  }
  // River channel below water level
  return WATER_LEVEL - 2.6;
}

test('createVoxelEmbankmentSkin builds 4-layer voxel embankment within <= 4 draw calls', () => {
  const bankSegments = sourceBankSegments(SAMPLE_SHORE_LINES, 0.35);
  assert.ok(bankSegments.length >= 2, 'sourceBankSegments should produce real bank segments');

  const skin = createVoxelEmbankmentSkin({
    bankSegments,
    sampleGroundY: sampleBankTerrain,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
  });

  try {
    assert.ok(skin.drawCalls > 0 && skin.drawCalls <= 4, `expected 1..4 draw calls, got ${skin.drawCalls}`);
    assert.equal(skin.group.children.length, skin.drawCalls);
    assert.ok(skin.group.children.length <= 4);

    assert.ok(skin.stats.layers.stoneSteps > 0, 'stone steps layer should have instances');
    assert.ok(skin.stats.layers.hedgeBands > 0, 'dual-row hedge bands should have instances');
    assert.ok(skin.stats.layers.timberDecks > 0, 'timber docks and lamp shafts should have instances');
    assert.ok(skin.stats.layers.lampHeads > 0, 'emissive lamp heads should have instances');
    assert.ok(
      skin.stats.totalInstances ===
        skin.stats.layers.stoneSteps +
          skin.stats.layers.hedgeBands +
          skin.stats.layers.timberDecks +
          skin.stats.layers.lampHeads,
    );

    // Every child must be an InstancedMesh and no PointLight may exist anywhere in the tree.
    let pointLightCount = 0;
    skin.group.traverse((obj) => {
      if (obj.isPointLight) pointLightCount += 1;
      if (obj !== skin.group) {
        assert.ok(obj.isInstancedMesh, `expected InstancedMesh child, got ${obj.type}`);
      }
    });
    assert.equal(pointLightCount, 0, 'PointLight count must be strictly 0');
  } finally {
    skin.dispose();
  }
});

test('all generated nodes enforce decorative/estimated userData and zero raycast hits', () => {
  const bankSegments = sourceBankSegments([
    [
      [0, 0],
      [60, 0],
    ],
  ]);

  const skin = createVoxelEmbankmentSkin({
    bankSegments,
    sampleGroundY: (_x, z) => (z >= 0 ? WATER_LEVEL + 2.4 : WATER_LEVEL - 2.0),
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
  });

  try {
    // Verify userData contract on group and every InstancedMesh
    skin.group.traverse((obj) => {
      assert.equal(obj.userData.decorative, VOXEL_EMBANKMENT_USER_DATA.decorative);
      assert.equal(obj.userData.decorativeVisual, VOXEL_EMBANKMENT_USER_DATA.decorativeVisual);
      assert.equal(obj.userData.estimated, VOXEL_EMBANKMENT_USER_DATA.estimated);
      assert.equal(obj.userData.derivedFrom, VOXEL_EMBANKMENT_USER_DATA.derivedFrom);
      assert.equal(typeof obj.raycast, 'function');
    });

    skin.group.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();

    // Shoot multiple rays directly through the steps, promenade, hedges, docks, and lamps
    const probes = [
      [new THREE.Vector3(10, WATER_LEVEL + 10, 1.5), new THREE.Vector3(0, -1, 0)],
      [new THREE.Vector3(25, WATER_LEVEL + 10, 3.2), new THREE.Vector3(0, -1, 0)],
      [new THREE.Vector3(30, WATER_LEVEL + 1.2, -5), new THREE.Vector3(0, 0, 1)],
      [new THREE.Vector3(15, WATER_LEVEL + 0.4, -1.5), new THREE.Vector3(0, -1, 0)],
    ];

    for (const [origin, dir] of probes) {
      raycaster.set(origin, dir.normalize());
      const hits = raycaster.intersectObject(skin.group, true);
      assert.equal(hits.length, 0, `decorative embankment must never be hit by raycast (hits=${hits.length})`);
    }
  } finally {
    skin.dispose();
  }
});

test('spatial fit: steps span water to bank top, hedges sit inland, docks project seaward, colors stay natural', () => {
  const bankSegments = [[[-20, 0], [40, 0]]];
  // Land is z > 0 (y = 30.8), water is z < 0 (y = 26.0), water surface = 28.4
  const skin = createVoxelEmbankmentSkin({
    bankSegments,
    sampleGroundY: (_x, z) => (z > 0 ? WATER_LEVEL + 2.4 : WATER_LEVEL - 2.4),
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
  });

  try {
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const color = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };

    // 1. Stone steps span from slightly below waterLevel up to above bank crest (railing)
    let minStepBottom = Infinity;
    let maxStepTop = -Infinity;
    const stoneMesh = skin.meshes.stoneSteps;
    for (let i = 0; i < stoneMesh.count; i += 1) {
      stoneMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scl);
      minStepBottom = Math.min(minStepBottom, pos.y - scl.y * 0.5);
      maxStepTop = Math.max(maxStepTop, pos.y + scl.y * 0.5);
      assert.ok(pos.x >= -22 && pos.x <= 42, `stone x out of segment bounds: ${pos.x}`);
    }
    assert.ok(minStepBottom < WATER_LEVEL, `lowest step should dip below water (${minStepBottom} < ${WATER_LEVEL})`);
    assert.ok(maxStepTop > WATER_LEVEL + 2.4, `top rail/curb should reach above bank crest (${maxStepTop})`);

    // 2. Dual-row hedges sit inland (z > 0) and avoid neon green saturation
    const hedgeMesh = skin.meshes.hedgeBands;
    let minHedgeZ = Infinity;
    let maxHedgeZ = -Infinity;
    for (let i = 0; i < hedgeMesh.count; i += 1) {
      hedgeMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scl);
      minHedgeZ = Math.min(minHedgeZ, pos.z);
      maxHedgeZ = Math.max(maxHedgeZ, pos.z);
      hedgeMesh.getColorAt(i, color);
      color.getHSL(hsl, THREE.SRGBColorSpace);
      assert.ok(hsl.s <= 0.50, `hedge sRGB color must not be neon green (saturation=${hsl.s.toFixed(3)})`);
    }
    assert.ok(minHedgeZ > 1.0, `hedges should be placed inland (minHedgeZ=${minHedgeZ})`);
    assert.ok(maxHedgeZ - minHedgeZ >= 0.8, 'hedges should form a dual-row stepped band');

    // 3. At least one timber dock element projects over water (z < 0)
    const timberMesh = skin.meshes.timberDecks;
    let hasSeawardDock = false;
    for (let i = 0; i < timberMesh.count; i += 1) {
      timberMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scl);
      if (pos.z < -0.5) hasSeawardDock = true;
    }
    assert.ok(hasSeawardDock, 'nodal timber dock should project toward water side (z < 0)');
  } finally {
    skin.dispose();
  }
});

test('quality tiers, chunk local origin/bounds, distance culling, and determinism work cleanly', () => {
  const rawSegments = [[[100, 200], [180, 200]]];
  const sampleGround = (_x, z) => (z >= 200 ? 31.0 : 25.0);

  const low = createVoxelEmbankmentSkin({
    bankSegments: rawSegments,
    sampleGroundY: sampleGround,
    waterLevel: 28.0,
    qualityTier: 'low',
    originX: 100,
    originZ: 200,
  });
  const ultraA = createVoxelEmbankmentSkin({
    bankSegments: rawSegments,
    sampleGroundY: sampleGround,
    waterLevel: 28.0,
    qualityTier: 'ultra',
    originX: 100,
    originZ: 200,
  });
  const ultraB = createVoxelEmbankmentSkin({
    bankSegments: rawSegments,
    sampleGroundY: sampleGround,
    waterLevel: 28.0,
    qualityTier: 'ultra',
    originX: 100,
    originZ: 200,
  });

  try {
    assert.ok(ultraA.stats.totalInstances > low.stats.totalInstances, 'ultra tier should be denser than low tier');
    assert.deepEqual(ultraA.stats, ultraB.stats, 'generation must be deterministic');
    assert.deepEqual(
      Array.from(ultraA.meshes.stoneSteps.instanceMatrix.array),
      Array.from(ultraB.meshes.stoneSteps.instanceMatrix.array),
    );

    // Distance visibility helper uses world-space camera coordinates relative to originX/originZ
    assert.equal(ultraA.setVisibleDistance({ x: 140, y: 35, z: 200 }, 120), true);
    assert.equal(ultraA.group.visible, true);
    assert.equal(ultraA.setVisibleDistance({ x: 900, y: 35, z: 900 }, 120), false);
    assert.equal(ultraA.group.visible, false);
  } finally {
    low.dispose();
    ultraA.dispose();
    ultraB.dispose();
  }
});

test('dispose releases all geometries, materials, instanced meshes, and clears group idempotently', () => {
  const skin = createVoxelEmbankmentSkin({
    bankSegments: normalizeBankSegments([{ start: [0, 0], end: [45, 0] }]),
    sampleGroundY: (_x, z) => (z >= 0 ? 30.5 : 26.0),
    waterLevel: 28.0,
    qualityTier: 'medium',
  });

  let geoDisposed = 0;
  let matDisposed = 0;
  let meshDisposed = 0;
  const activeCount = skin.group.children.length;
  assert.ok(activeCount > 0 && activeCount <= 4);

  for (const mesh of skin.group.children) {
    const origGeoDispose = mesh.geometry.dispose.bind(mesh.geometry);
    mesh.geometry.dispose = () => { geoDisposed += 1; origGeoDispose(); };
    const origMatDispose = mesh.material.dispose.bind(mesh.material);
    mesh.material.dispose = () => { matDisposed += 1; origMatDispose(); };
    const origMeshDispose = mesh.dispose.bind(mesh);
    mesh.dispose = () => { meshDisposed += 1; origMeshDispose(); };
  }

  assert.equal(skin.isDisposed(), false);
  skin.dispose();
  assert.equal(skin.isDisposed(), true);
  assert.equal(skin.group.children.length, 0);
  assert.equal(skin.group.visible, false);
  assert.equal(geoDisposed, activeCount);
  assert.equal(matDisposed, activeCount);
  assert.equal(meshDisposed, activeCount);

  // Second dispose call must be a safe no-op
  skin.dispose();
  assert.equal(geoDisposed, activeCount);
  assert.equal(matDisposed, activeCount);
  assert.equal(meshDisposed, activeCount);
});

test('empty bankSegments yields 0 draw calls cleanly and source has zero PointLight / rAF calls', async () => {
  const empty = createVoxelEmbankmentSkin({
    bankSegments: [],
    sampleGroundY: () => 30,
    waterLevel: 28,
  });
  assert.equal(empty.drawCalls, 0);
  assert.equal(empty.stats.totalInstances, 0);
  assert.equal(empty.group.children.length, 0);
  empty.dispose();

  const source = await readFile(new URL('../src/voxel-embankment.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\s*\(/.test(source), false, 'source must contain zero PointLight calls');
  assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, 'source must contain zero requestAnimationFrame calls');
});

test('adjacent chunk bounds use half-open [min, max) intervals with zero duplicates or omissions on shared edges', () => {
  const sampleGroundX = (_x, z) => (z >= 0 ? WATER_LEVEL + 2.4 : WATER_LEVEL - 2.4);
  const sampleGroundZ = (x, _z) => (x >= 0 ? WATER_LEVEL + 2.4 : WATER_LEVEL - 2.4);

  // Case 1: Single station centered exactly on shared X boundary x = 10
  const boundaryOnlySeg = [[[9, 0], [11, 0]]];
  const fullSingle = createVoxelEmbankmentSkin({
    bankSegments: boundaryOnlySeg,
    sampleGroundY: sampleGroundX,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
  });
  const leftSingle = createVoxelEmbankmentSkin({
    bankSegments: boundaryOnlySeg,
    sampleGroundY: sampleGroundX,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    bounds: { minX: 0, maxX: 10, minZ: -10, maxZ: 10 },
  });
  const rightSingle = createVoxelEmbankmentSkin({
    bankSegments: boundaryOnlySeg,
    sampleGroundY: sampleGroundX,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    bounds: { minX: 10, maxX: 20, minZ: -10, maxZ: 10 },
  });

  // Case 2: Multi-station segment crossing shared X boundary x = 10 (stations at x = 8, 10, 12)
  const crossXSeg = [[[7, 0], [13, 0]]];
  const fullCrossX = createVoxelEmbankmentSkin({
    bankSegments: crossXSeg,
    sampleGroundY: sampleGroundX,
    waterLevel: WATER_LEVEL,
    qualityTier: 'ultra',
  });
  const leftCrossX = createVoxelEmbankmentSkin({
    bankSegments: crossXSeg,
    sampleGroundY: sampleGroundX,
    waterLevel: WATER_LEVEL,
    qualityTier: 'ultra',
    bounds: { minX: 0, maxX: 10, minZ: -10, maxZ: 10 },
  });
  const rightCrossX = createVoxelEmbankmentSkin({
    bankSegments: crossXSeg,
    sampleGroundY: sampleGroundX,
    waterLevel: WATER_LEVEL,
    qualityTier: 'ultra',
    bounds: { minX: 10, maxX: 20, minZ: -10, maxZ: 10 },
  });

  // Case 3: Multi-station segment crossing shared Z boundary z = 10 (stations at z = 8, 10, 12)
  const crossZSeg = [[[0, 7], [0, 13]]];
  const fullCrossZ = createVoxelEmbankmentSkin({
    bankSegments: crossZSeg,
    sampleGroundY: sampleGroundZ,
    waterLevel: WATER_LEVEL,
    qualityTier: 'ultra',
  });
  const southCrossZ = createVoxelEmbankmentSkin({
    bankSegments: crossZSeg,
    sampleGroundY: sampleGroundZ,
    waterLevel: WATER_LEVEL,
    qualityTier: 'ultra',
    bounds: { minX: -10, maxX: 10, minZ: 0, maxZ: 10 },
  });
  const northCrossZ = createVoxelEmbankmentSkin({
    bankSegments: crossZSeg,
    sampleGroundY: sampleGroundZ,
    waterLevel: WATER_LEVEL,
    qualityTier: 'ultra',
    bounds: { minX: -10, maxX: 10, minZ: 10, maxZ: 20 },
  });

  try {
    assert.ok(fullSingle.stats.totalInstances > 0, 'full unclipped segment must generate instances');
    assert.equal(leftSingle.stats.totalInstances, 0, 'point on maxX must be excluded from [minX, maxX)');
    assert.equal(rightSingle.stats.totalInstances, fullSingle.stats.totalInstances, 'point on minX must be included in [minX, maxX)');
    assert.equal(
      leftSingle.stats.totalInstances + rightSingle.stats.totalInstances,
      fullSingle.stats.totalInstances,
      'adjacent X chunks must sum to exact unclipped instance count with 0 duplicates and 0 omissions',
    );

    assert.equal(leftCrossX.stats.stationsGenerated, 1);
    assert.equal(rightCrossX.stats.stationsGenerated, 2);
    assert.equal(
      leftCrossX.stats.stationsGenerated + rightCrossX.stats.stationsGenerated,
      fullCrossX.stats.stationsGenerated,
    );
    assert.equal(
      leftCrossX.stats.totalInstances + rightCrossX.stats.totalInstances,
      fullCrossX.stats.totalInstances,
      'adjacent X chunks across multi-station segment must sum to exact unclipped instance count',
    );

    assert.equal(southCrossZ.stats.stationsGenerated, 1);
    assert.equal(northCrossZ.stats.stationsGenerated, 2);
    assert.equal(
      southCrossZ.stats.stationsGenerated + northCrossZ.stats.stationsGenerated,
      fullCrossZ.stats.stationsGenerated,
    );
    assert.equal(
      southCrossZ.stats.totalInstances + northCrossZ.stats.totalInstances,
      fullCrossZ.stats.totalInstances,
      'adjacent Z chunks across multi-station segment must sum to exact unclipped instance count',
    );
  } finally {
    fullSingle.dispose();
    leftSingle.dispose();
    rightSingle.dispose();
    fullCrossX.dispose();
    leftCrossX.dispose();
    rightCrossX.dispose();
    fullCrossZ.dispose();
    southCrossZ.dispose();
    northCrossZ.dispose();
  }
});

test('baseline neutrality: omitting enableRhythmProps matches explicit false output identically', () => {
  const bankSegments = [[[0, 0], [160, 0]]];
  const sampleGround = (_x, z) => (z >= 0 ? WATER_LEVEL + 2.4 : WATER_LEVEL - 2.4);

  const defaultSkin = createVoxelEmbankmentSkin({
    bankSegments,
    sampleGroundY: sampleGround,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
  });
  const explicitFalseSkin = createVoxelEmbankmentSkin({
    bankSegments,
    sampleGroundY: sampleGround,
    waterLevel: WATER_LEVEL,
    qualityTier: 'high',
    enableRhythmProps: false,
  });

  try {
    assert.equal(defaultSkin.rhythm, undefined);
    assert.equal(explicitFalseSkin.rhythm, undefined);
    assert.deepEqual(defaultSkin.stats, explicitFalseSkin.stats);
    assert.equal(defaultSkin.drawCalls, explicitFalseSkin.drawCalls);
    for (const key of ['stoneSteps', 'hedgeBands', 'timberDecks', 'lampHeads']) {
      assert.deepEqual(
        Array.from(defaultSkin.meshes[key].instanceMatrix.array),
        Array.from(explicitFalseSkin.meshes[key].instanceMatrix.array),
      );
    }
  } finally {
    defaultSkin.dispose();
    explicitFalseSkin.dispose();
  }
});
