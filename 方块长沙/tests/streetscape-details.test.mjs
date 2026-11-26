import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityClouds } from '../src/city-clouds.mjs';
import { createStreetscapeKit } from '../src/streetscape-details.mjs';

test('city-clouds 生成单个 InstancedMesh 浮云并支持三时段配色与清理', () => {
  const scene = new THREE.Scene();
  const clouds = createCityClouds(scene, { cloudCount: 12 });
  assert.equal(scene.children.includes(clouds.mesh), true);
  assert.equal(clouds.mesh.isInstancedMesh, true);
  assert.equal(clouds.mesh.castShadow, false);
  assert.ok(clouds.evidence().instanceCount >= 24);

  clouds.setTime('sunset');
  assert.equal(clouds.evidence().mode, 'sunset');
  clouds.setTime('night');
  assert.equal(clouds.evidence().mode, 'night');
  clouds.update(0.1, 100, -50, 0, 0);

  clouds.dispose();
  assert.equal(scene.children.includes(clouds.mesh), false);
});

test('streetscape-details 按分块合批生成斑马线、行道树、雨棚、招牌与屋顶细节且不改物理数据', () => {
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const kit = createStreetscapeKit({
    surfaces: { texture: () => dummyTex },
    createMaterial: (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts }),
  });

  const entry = {
    key: '0_0',
    originX: 0,
    originZ: 0,
    group: new THREE.Group(),
    roads: [{
      id: 'r1',
      kind: 'tertiary',
      width: 8,
      crossSection: { bands: [{ min: -5, max: 5 }] },
      points: [{ x: 0, y: 10, z: 0 }, { x: 80, y: 10, z: 0 }],
    }],
    buildings: [{
      id: 'b1',
      minY: 10,
      maxY: 26,
      height: 16,
      polygon: [[10, 10], [30, 10], [30, 26], [10, 26]],
    }],
    furniture: [],
  };

  const result = kit.buildChunkDetails(entry, {
    heightAt: () => 10,
    buildingsAt: () => false,
    waterAt: () => false,
  });

  assert.ok(result.counts.markings > 0, '应生成斑马线与停止线');
  assert.ok(result.counts.trees > 0, '应生成行道树');
  assert.ok(result.counts.drawCalls <= 7, '全分块街景细节合批不超过 7 个 Draw Call');
  assert.equal(entry.furniture.length, 0, '纯视觉表达层不得写入物理障碍列表');

  kit.setTime('night');
  assert.equal(kit.evidence().timeMode, 'night');
  kit.dispose();
  dummyTex.dispose();
});
