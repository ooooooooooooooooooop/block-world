import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { ARCH_BRIDGES } from '../src/arch-bridge-data.mjs';
import {
  BRIDGE_LAMP_HDR_EMISSIVE,
  BRIDGE_VOXEL_USER_DATA,
  createBridgeVoxelDetailLayer,
} from '../src/bridge-voxel-detail.mjs';

function makeOrangeBridgeSample() {
  const mainConfig = ARCH_BRIDGES[0];
  const deckY = 18.5;
  const spanLengths = [76, 76, 50];
  const bridgeSpans = [];
  const piers = [];
  let cursorX = 0;

  for (let i = 0; i < spanLengths.length; i++) {
    const len = spanLengths[i];
    const startX = cursorX;
    const endX = cursorX + len;
    const rise = len * mainConfig.riseRatio;
    bridgeSpans.push({
      start: { x: startX, y: deckY, z: 0 },
      end: { x: endX, y: deckY, z: 0 },
      width: mainConfig.pierWidth,
      deckDepth: 0.65,
      crownDrop: mainConfig.crownDrop,
      coefficient: mainConfig.coefficient,
      rise,
      ribOffsets: mainConfig.ribOffsets,
      spandrelCount: mainConfig.spandrelCount,
    });
    if (i === 0) {
      piers.push({
        x: startX,
        y: deckY - 0.65 - mainConfig.crownDrop - rise,
        z: 0,
        width: mainConfig.pierWidth,
        depth: mainConfig.pierDepth,
        nx: 0,
        nz: 1,
      });
    }
    piers.push({
      x: endX,
      y: deckY - 0.65 - mainConfig.crownDrop - rise,
      z: 0,
      width: mainConfig.pierWidth,
      depth: mainConfig.pierDepth,
      nx: 0,
      nz: 1,
    });
    cursorX = endX;
  }

  return { bridgeSpans, piers, deckY };
}

test('generates authentic double-curvature arch bridge voxel details within <= 3 draw calls', () => {
  const { bridgeSpans, piers, deckY } = makeOrangeBridgeSample();
  const layer = createBridgeVoxelDetailLayer({
    bridgeSpans,
    piers,
    qualityTier: 'high',
    nightFactor: 0,
  });

  try {
    const stats = layer.getStats();
    assert.ok(stats.drawCalls > 0 && stats.drawCalls <= 3, `expected 1..3 draw calls, got ${stats.drawCalls}`);
    assert.ok(stats.counts.guardrails > 0, 'guardrails should be generated');
    assert.ok(stats.counts.pierCaps > 0, 'stepped pier caps should be generated');
    assert.ok(stats.counts.archRibs > 0, 'double-curvature arch rib detail strips should be generated');
    assert.ok(stats.counts.spandrels > 0, 'open spandrel columns should be generated');
    assert.ok(stats.counts.lamps > 0, 'cantilevered deck streetlamps should be generated');
    assert.equal(stats.counts.lampHeads, stats.counts.lamps, 'each lamp should have one micro-emissive head');
    assert.equal(stats.totalInstances, stats.counts.masonry + stats.counts.lampPoles + stats.counts.lampHeads);

    let meshCount = 0;
    let lightCount = 0;
    layer.group.traverse((node) => {
      if (node.isMesh || node.isInstancedMesh) meshCount += 1;
      if (node.isLight || node.isPointLight) lightCount += 1;
    });
    assert.ok(meshCount <= 3, `expected <= 3 meshes in scene graph, got ${meshCount}`);
    assert.equal(lightCount, 0, 'must not create any Light / PointLight');

    // Verify authentic deck-arch geometry: lamp heads sit above deck, masonry has below-deck arch ribs & pier caps
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    let belowDeckMasonry = 0;
    let aboveDeckGuardrail = 0;
    for (let i = 0; i < layer.meshes.masonry.count; i++) {
      layer.meshes.masonry.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      if (pos.y < deckY - 0.5) belowDeckMasonry += 1;
      if (pos.y > deckY && pos.y < deckY + 1.5) aboveDeckGuardrail += 1;
      // Authentic upper-deck double-curvature arch bridge: no overhead through-arch steel ribs above guardrail height
      assert.ok(pos.y < deckY + 1.6, `masonry element should not rise into fake through-arch (y=${pos.y})`);
    }
    assert.ok(belowDeckMasonry > 0, 'arch ribs, spandrels and pier caps must sit below deck');
    assert.ok(aboveDeckGuardrail > 0, 'guardrails and posts must sit on deck edges');

    for (let i = 0; i < layer.meshes.lampHeads.count; i++) {
      layer.meshes.lampHeads.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      assert.ok(pos.y > deckY + 6.0 && pos.y < deckY + 7.5, `lamp head should hang at deck luminaire height (y=${pos.y})`);
    }
  } finally {
    layer.dispose();
  }
});

test('switches lamp head HDR emissive between day (0) and night (4.5) and supports quality tier transitions', () => {
  const { bridgeSpans, piers } = makeOrangeBridgeSample();
  const layer = createBridgeVoxelDetailLayer({
    bridgeSpans,
    piers,
    qualityTier: 'high',
    nightFactor: 0,
  });

  try {
    const highStats = layer.getStats();
    assert.equal(layer.materials.lampHeads.emissiveIntensity, 0);
    assert.equal(highStats.lampEmissiveIntensity, 0);

    layer.update({ nightFactor: 1 });
    assert.equal(layer.materials.lampHeads.emissiveIntensity, BRIDGE_LAMP_HDR_EMISSIVE);
    assert.equal(layer.materials.lampHeads.emissiveIntensity, 4.5);

    layer.update({ nightFactor: 0.5 });
    assert.equal(layer.materials.lampHeads.emissiveIntensity, 2.25);

    layer.update({ nightFactor: -2 });
    assert.equal(layer.materials.lampHeads.emissiveIntensity, 0);

    layer.update({ nightFactor: 3 });
    assert.equal(layer.materials.lampHeads.emissiveIntensity, 4.5);

    layer.update({ qualityTier: 'medium' });
    const mediumStats = layer.getStats();
    assert.equal(mediumStats.qualityTier, 'medium');
    assert.ok(mediumStats.drawCalls <= 3);
    assert.ok(mediumStats.totalInstances < highStats.totalInstances);

    layer.update({ qualityTier: 'low' });
    const lowStats = layer.getStats();
    assert.equal(lowStats.qualityTier, 'low');
    assert.ok(lowStats.drawCalls <= 3);
    assert.ok(lowStats.totalInstances < mediumStats.totalInstances);

    // Upgrade back to high without leaking draw calls
    layer.update({ qualityTier: 'high', nightFactor: 0 });
    const restoredStats = layer.getStats();
    assert.equal(restoredStats.qualityTier, 'high');
    assert.equal(restoredStats.drawCalls, highStats.drawCalls);
    assert.equal(restoredStats.totalInstances, highStats.totalInstances);
    assert.equal(restoredStats.lampEmissiveIntensity, 0);
  } finally {
    layer.dispose();
  }
});

test('marks all nodes with decorative/estimated metadata and blocks all raycast hits', () => {
  const { bridgeSpans, piers, deckY } = makeOrangeBridgeSample();
  const layer = createBridgeVoxelDetailLayer({ bridgeSpans, piers, qualityTier: 'high' });

  try {
    layer.group.updateMatrixWorld(true);
    let visited = 0;
    layer.group.traverse((node) => {
      visited += 1;
      assert.equal(node.userData.decorative, BRIDGE_VOXEL_USER_DATA.decorative);
      assert.equal(node.userData.decorativeVisual, BRIDGE_VOXEL_USER_DATA.decorativeVisual);
      assert.equal(node.userData.estimated, BRIDGE_VOXEL_USER_DATA.estimated);
      assert.equal(node.userData.derivedFrom, 'bridge-spans');
      assert.equal(typeof node.raycast, 'function');
      assert.notEqual(node.raycast, THREE.Mesh.prototype.raycast);
    });
    assert.equal(visited, 4, 'group + 3 InstancedMesh nodes should all be tagged');

    const raycaster = new THREE.Raycaster();
    const probes = [
      // Straight through guardrail
      [new THREE.Vector3(38, deckY + 0.6, -20), new THREE.Vector3(0, 0, 1)],
      // Straight down through deck & arch ribs
      [new THREE.Vector3(38, deckY + 12, 7.5), new THREE.Vector3(0, -1, 0)],
      // Straight through pier cap
      [new THREE.Vector3(76, deckY - 9, -20), new THREE.Vector3(0, 0, 1)],
      // Straight through lamp pole
      [new THREE.Vector3(20, deckY + 4, -20), new THREE.Vector3(0, 0, 1)],
    ];
    for (const [origin, dir] of probes) {
      raycaster.set(origin, dir.normalize());
      const hits = raycaster.intersectObject(layer.group, true);
      assert.equal(hits.length, 0, 'decorative bridge voxel layer must produce zero raycast hits');
    }
  } finally {
    layer.dispose();
  }
});

test('handles empty input, curved polyline spans, inferred piers, and clean idempotent dispose()', () => {
  const emptyLayer = createBridgeVoxelDetailLayer({ bridgeSpans: [], piers: [] });
  assert.equal(emptyLayer.getStats().drawCalls, 0);
  assert.equal(emptyLayer.getStats().totalInstances, 0);
  emptyLayer.dispose();

  const polylineLayer = createBridgeVoxelDetailLayer({
    bridgeSpans: [
      {
        points: [
          { x: 0, y: 16, z: 0 },
          { x: 25, y: 16.4, z: 2 },
          { x: 50, y: 16, z: 3 },
        ],
        width: 15,
        coefficient: 3.5,
      },
    ],
    qualityTier: 'medium',
    nightFactor: 1,
  });

  const stats = polylineLayer.getStats();
  assert.ok(stats.drawCalls > 0 && stats.drawCalls <= 3);
  assert.ok(stats.counts.pierCaps > 0, 'omitting piers should infer stepped pier caps at span supports');
  assert.equal(stats.lampEmissiveIntensity, 4.5);

  polylineLayer.dispose();
  const afterDispose = polylineLayer.getStats();
  assert.equal(afterDispose.disposed, true);
  assert.equal(afterDispose.drawCalls, 0);
  assert.equal(afterDispose.totalInstances, 0);
  assert.equal(polylineLayer.group.children.length, 0);
  assert.equal(polylineLayer.meshes.masonry, null);
  assert.equal(polylineLayer.meshes.lampPoles, null);
  assert.equal(polylineLayer.meshes.lampHeads, null);

  // Idempotent dispose and safe no-op update after dispose
  assert.doesNotThrow(() => {
    polylineLayer.update({ nightFactor: 0.2, qualityTier: 'low' });
    polylineLayer.dispose();
  });
});

test('source file obeys art redlines: zero PointLight and zero requestAnimationFrame calls', async () => {
  const source = await readFile(new URL('../src/bridge-voxel-detail.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\s*(?:\?\.\s*)?\(/.test(source), false);
  assert.equal(/\brequestAnimationFrame\s*(?:\?\.\s*)?\(/.test(source), false);
});
