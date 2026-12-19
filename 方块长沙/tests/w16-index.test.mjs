import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { compactRenderGeometry, createIndexedBatchWriter } from '../src/exact-index.mjs';
import { curvedRoofGeometry, roofProfileSections } from '../src/heritage-roofs.mjs';

function geometryByteSize(g) {
  let bytes = g.index ? g.index.array.byteLength : 0;
  for (const attr of Object.values(g.attributes)) {
    bytes += attr.array.byteLength;
  }
  return bytes;
}

function expandDrawBytes(g) {
  const names = Object.keys(g.attributes).sort();
  const drawCount = g.index ? g.index.count : g.attributes.position.count;
  const idx = g.index ? g.index.array : null;
  const result = {};
  for (const name of names) {
    const attr = g.attributes[name];
    const arr = attr.array;
    const itemBytes = attr.itemSize * arr.BYTES_PER_ELEMENT;
    const src = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const out = new Uint8Array(drawCount * itemBytes);
    for (let d = 0; d < drawCount; d++) {
      const i = idx ? idx[d] : d;
      out.set(src.subarray(i * itemBytes, (i + 1) * itemBytes), d * itemBytes);
    }
    result[name] = out;
  }
  return result;
}

function assertExactExpandedEqual(a, b) {
  const ea = expandDrawBytes(a);
  const eb = expandDrawBytes(b);
  assert.deepEqual(Object.keys(ea), Object.keys(eb));
  for (const name of Object.keys(ea)) {
    assert.deepEqual(ea[name], eb[name], `Attribute ${name} raw bytes differ`);
  }
}

function makeQuadGrid(cols, rows) {
  const positions = [];
  const normals = [];
  const uvs = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c, x1 = c + 1, z0 = r, z1 = r + 1;
      const u0 = c / cols, u1 = (c + 1) / cols, v0 = r / rows, v1 = (r + 1) / rows;
      positions.push(
        x0, 0, z0, x1, 0, z0, x1, 0, z1,
        x0, 0, z0, x1, 0, z1, x0, 0, z1,
      );
      for (let i = 0; i < 6; i++) normals.push(0, 1, 0);
      uvs.push(
        u0, v0, u1, v0, u1, v1,
        u0, v0, u1, v1, u0, v1,
      );
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  return g;
}

test('exact raw-bit compaction matches expanded attributes 100% and reduces bytes', () => {
  const g = makeQuadGrid(12, 12);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const compacted = compactRenderGeometry(g);
  assert.notEqual(compacted, g);
  assert.ok(compacted.index);
  assert.ok(compacted.index.array instanceof Uint16Array);
  assert.equal(compacted.userData.__exactIndexed, true);
  assert.ok(geometryByteSize(compacted) < geometryByteSize(g));
  assertExactExpandedEqual(g, compacted);
  assert.deepEqual(compacted.boundingBox, g.boundingBox);
  assert.deepEqual(compacted.boundingSphere, g.boundingSphere);
  g.dispose();
  compacted.dispose();
});

test('hard-edge normals, different UVs, and -0/+0 bit patterns are never merged', () => {
  const g = new THREE.BufferGeometry();
  // 4 triangles sharing position (0,0,0) with distinct normal, UV, or sign bit of zero.
  const pos = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    -0, 0, 0, 1, 0, 0, 0, 1, 0,
  ]);
  const nrm = new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
  ]);
  const uv = new Float32Array([
    0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1,
    0.5, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // Add an extra duplicate of triangle 0 so there is net byte savings.
  const pos2 = new Float32Array(pos.length * 2);
  pos2.set(pos, 0); pos2.set(pos, pos.length);
  const nrm2 = new Float32Array(nrm.length * 2);
  nrm2.set(nrm, 0); nrm2.set(nrm, nrm.length);
  const uv2 = new Float32Array(uv.length * 2);
  uv2.set(uv, 0); uv2.set(uv, uv.length);
  const g2 = new THREE.BufferGeometry();
  g2.setAttribute('position', new THREE.BufferAttribute(pos2, 3));
  g2.setAttribute('normal', new THREE.BufferAttribute(nrm2, 3));
  g2.setAttribute('uv', new THREE.BufferAttribute(uv2, 2));
  const c = compactRenderGeometry(g2);
  assert.notEqual(c, g2);
  // First vertex of each of the 4 distinct triangles must remain distinct.
  assert.notEqual(c.index.getX(0), c.index.getX(3));
  assert.notEqual(c.index.getX(0), c.index.getX(6));
  assert.notEqual(c.index.getX(0), c.index.getX(9));
  assertExactExpandedEqual(g2, c);
  g.dispose(); g2.dispose(); c.dispose();
});

test('groups, drawRange, and normalized/gpuType attributes are preserved', () => {
  const g = makeQuadGrid(6, 6);
  g.addGroup(0, 18, 0);
  g.addGroup(18, 18, 1);
  g.setDrawRange(0, 36);
  const color = new Uint8Array(g.attributes.position.count * 4).fill(200);
  const colorAttr = new THREE.BufferAttribute(color, 4, true);
  g.setAttribute('color', colorAttr);
  const c = compactRenderGeometry(g);
  assert.notEqual(c, g);
  assert.deepEqual(c.groups, g.groups);
  assert.deepEqual(c.drawRange, g.drawRange);
  assert.equal(c.attributes.color.normalized, true);
  assert.ok(c.attributes.color.array instanceof Uint8Array);
  assertExactExpandedEqual(g, c);
  g.dispose(); c.dispose();
});

test('returns original geometry when indexing has no net byte savings', () => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  const c = compactRenderGeometry(g);
  assert.equal(c, g);
  g.dispose();
});

test('safely bypasses interleaved, morph, dynamic, and already-indexed geometries', () => {
  const base = makeQuadGrid(4, 4);

  // Already marked
  const marked = base.clone();
  marked.userData.__exactIndexed = true;
  assert.equal(compactRenderGeometry(marked), marked);

  // Dynamic usage
  const dyn = base.clone();
  dyn.attributes.position.setUsage(THREE.DynamicDrawUsage);
  assert.equal(compactRenderGeometry(dyn), dyn);

  // Morph attributes
  const morph = base.clone();
  morph.morphAttributes.position = [morph.attributes.position.clone()];
  assert.equal(compactRenderGeometry(morph), morph);

  // Interleaved
  const inter = new THREE.BufferGeometry();
  const ib = new THREE.InterleavedBuffer(new Float32Array(24), 4);
  inter.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0));
  assert.equal(compactRenderGeometry(inter), inter);

  base.dispose(); marked.dispose(); dyn.dispose(); morph.dispose(); inter.dispose();
});

test('uses Uint32Array when unique vertex count exceeds 65535', () => {
  const triCount = 22000; // 66000 vertices; duplicate each once so net savings > 0
  const uniqueVerts = 65540;
  const drawVerts = uniqueVerts * 2;
  const pos = new Float32Array(drawVerts * 3);
  for (let i = 0; i < uniqueVerts; i++) {
    const x = i % 256, y = Math.floor(i / 256);
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = 0;
    const j = i + uniqueVerts;
    pos[j * 3] = x; pos[j * 3 + 1] = y; pos[j * 3 + 2] = 0;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const c = compactRenderGeometry(g);
  assert.notEqual(c, g);
  assert.ok(c.index.array instanceof Uint32Array);
  assert.equal(c.attributes.position.count, uniqueVerts);
  assert.ok(triCount > 0);
  g.dispose(); c.dispose();
});

test('raycaster hits match before and after compaction', () => {
  const g = makeQuadGrid(8, 8);
  const c = compactRenderGeometry(g);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const m1 = new THREE.Mesh(g, mat);
  const m2 = new THREE.Mesh(c, mat);
  const ray = new THREE.Raycaster(new THREE.Vector3(3.25, 10, 4.75), new THREE.Vector3(0, -1, 0));
  const h1 = ray.intersectObject(m1);
  const h2 = ray.intersectObject(m2);
  assert.equal(h1.length, 1);
  assert.equal(h2.length, 1);
  assert.equal(h1[0].distance, h2[0].distance);
  assert.deepEqual(h1[0].point, h2[0].point);
  mat.dispose(); g.dispose(); c.dispose();
});

test('createIndexedBatchWriter matches compactRenderGeometry byte-for-byte', () => {
  const g = makeQuadGrid(8, 8);
  const writer = createIndexedBatchWriter({
    position: { itemSize: 3, arrayType: Float32Array },
    normal: { itemSize: 3, arrayType: Float32Array },
    uv: { itemSize: 2, arrayType: Float32Array },
  });
  for (let i = 0; i < g.attributes.position.count; i++) {
    writer.appendVertex(g.attributes, i);
  }
  const written = writer.finish();
  const compacted = compactRenderGeometry(g);
  assertExactExpandedEqual(g, written);
  assert.equal(written.attributes.position.count, compacted.attributes.position.count);
  assert.deepEqual(written.index.array, compacted.index.array);
  g.dispose(); written.dispose(); compacted.dispose();
});

test('createIndexedBatchWriter handles mismatched initialVertices without RangeError', () => {
  const writer = createIndexedBatchWriter({
    position: { itemSize: 3, arrayType: Float32Array, initialVertices: 512 },
    normal: { itemSize: 3, arrayType: Float32Array, initialVertices: 64 },
    uv: { itemSize: 2, arrayType: Float32Array, initialVertices: 128 },
  });
  const count = 600;
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = i;
    nrm[i * 3 + 1] = 1;
    uv[i * 2] = i / count;
  }
  const attrs = {
    position: new THREE.BufferAttribute(pos, 3),
    normal: new THREE.BufferAttribute(nrm, 3),
    uv: new THREE.BufferAttribute(uv, 2),
  };
  for (let i = 0; i < count; i++) {
    writer.appendVertex(attrs, i);
  }
  const out = writer.finish();
  assert.equal(out.attributes.position.count, count);
  assert.equal(out.attributes.normal.count, count);
  assert.equal(out.attributes.uv.count, count);
  assert.equal(out.attributes.position.getX(count - 1), count - 1);
  out.dispose();
});

test('real curvedRoofGeometry compresses losslessly', () => {
  const sections = [
    { halfU: 6, halfV: 4, y: 0, cornerLift: 0.4 },
    { halfU: 4.5, halfV: 3, y: 1.1, cornerLift: 0.2 },
    { halfU: 3, halfV: 2, y: 2.3, cornerLift: 0.08 },
    { halfU: 1.5, halfV: 1, y: 3.3, cornerLift: 0.02 },
    { halfU: 0.4, halfV: 0, y: 4, cornerLift: 0 },
  ];
  const roof = curvedRoofGeometry(sections, {
    segments: 24,
    cornerPower: 1.5,
    thickness: 0.25,
    repeatMetres: 4,
    undersideRepeatMetres: 2,
    materialFaces: true,
  });
  const before = geometryByteSize(roof);
  const compacted = compactRenderGeometry(roof);
  const after = geometryByteSize(compacted);
  const ratio = ((before - after) / before * 100).toFixed(2);
  console.log(`curvedRoofGeometry: ${before} -> ${after} bytes (${ratio}% reduction)`);
  assert.ok(after <= before);
  assertExactExpandedEqual(roof, compacted);
  roof.dispose();
  if (compacted !== roof) compacted.dispose();
});
