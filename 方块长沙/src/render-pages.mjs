import * as THREE from 'three';
import { RENDER_CELL_METRES } from './render-batches.mjs';
import { SCENIC_QUERY_LAYER } from './scenic-static-batches.mjs';

export const RENDER_DOMAINS = Object.freeze(['static-shell', 'mutable-slot', 'dynamic-entity']);
export const DEFAULT_LOD_BANDS = Object.freeze({ near: 35, mid: 100, hysteresis: 0.1 });

export function selectLodTier(distance, { previousTier, bands = DEFAULT_LOD_BANDS, landmarkOverride } = {}) {
  const { near, mid, hysteresis } = bands;
  const boundary = (nominal, finer, coarser) => {
    if (finer.includes(previousTier)) return nominal * (1 + hysteresis);
    if (coarser.includes(previousTier)) return nominal * (1 - hysteresis);
    return nominal;
  };
  let tier = 'far';
  if (distance < boundary(near, ['near'], ['mid', 'far'])) tier = 'near';
  else if (distance < boundary(mid, ['near', 'mid'], ['far'])) tier = 'mid';
  if (landmarkOverride && landmarkOverride.projectedPixels >= landmarkOverride.minPixels) {
    const minimum = landmarkOverride.tier ?? 'mid';
    if (minimum === 'near' || (minimum === 'mid' && tier === 'far')) tier = minimum;
  }
  return tier;
}

function prepareItem(item, index, enabled) {
  const { domain, x = 0, y = 0, z = 0, geometry, material, materialSignature, lodTier = 'near',
    castShadow = false, receiveShadow = false, layerMask = 1, visibilityKey = '',
    object, matrix, slotId = index } = item;
  if (!RENDER_DOMAINS.includes(domain)) throw new TypeError('Explicit render domain required');
  if (![x, y, z].every(Number.isFinite)) throw new TypeError('Invalid render item position');
  const position = new THREE.Vector3(x, y, z);
  const transform = matrix ? matrix.clone() : new THREE.Matrix4();
  // Matrix is relative to the item's world-space anchor.
  const { elements } = transform;
  elements[12] += x;
  elements[13] += y;
  elements[14] += z;
  const canBatch = enabled && domain === 'static-shell' && !object && geometry?.isBufferGeometry
    && material?.isMaterial && typeof materialSignature === 'string' && !material.transparent
    && !material.transmission && material.blending === THREE.NormalBlending && material.depthWrite
    && !material.isShaderMaterial
    && (material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile
      || material.userData?.renderPageBatchable === true)
    && !geometry.isInstancedBufferGeometry && !Object.keys(geometry.morphAttributes).length
    && geometry.drawRange.start === 0 && geometry.drawRange.count === Infinity
    && transform.determinant() > 0;
  const pageX = Math.floor(x / RENDER_CELL_METRES) * RENDER_CELL_METRES;
  const pageZ = Math.floor(z / RENDER_CELL_METRES) * RENDER_CELL_METRES;
  const pageKey = `${pageX / RENDER_CELL_METRES}_${pageZ / RENDER_CELL_METRES}`;
  // Actual material and render state provide a second compatibility guard.
  const key = canBatch ? JSON.stringify([
    pageKey, materialSignature, material.uuid, lodTier, castShadow, receiveShadow, layerMask, visibilityKey,
  ]) : null;
  return { key, pageKey, pageX, pageZ, position, transform, slotId, domain, geometry, material,
    renderMatrix: matrix, castShadow, receiveShadow, layerMask, visibilityKey, object, sourceMesh: item.sourceMesh };
}

function drawCalls(object) {
  let count = 0;
  const visit = node => {
    if (!node.visible) return;
    if (node.isMesh || node.isLine || node.isPoints || node.isSprite) {
      count += Array.isArray(node.material)
        ? (node.geometry?.groups ?? []).filter(group => node.material[group.materialIndex]?.visible).length
        : Number(node.material?.visible ?? false);
    }
    node.children.forEach(visit);
  };
  visit(object);
  return count;
}

function configureMesh(mesh, item) {
  mesh.castShadow = item.castShadow;
  mesh.receiveShadow = item.receiveShadow;
  mesh.layers.mask = item.layerMask;
  return mesh;
}

function makeMesh(item) {
  const mesh = configureMesh(new THREE.Mesh(item.geometry, item.material), item);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(item.transform);
  return mesh;
}

function supportsInstancedNormals({ elements: e }) {
  // Three's instancing normal transform assumes orthogonal basis vectors.
  const perpendicular = (i, j) => Math.abs(e[i] * e[j] + e[i + 1] * e[j + 1] + e[i + 2] * e[j + 2])
    <= 1e-7 * Math.hypot(e[i], e[i + 1], e[i + 2]) * Math.hypot(e[j], e[j + 1], e[j + 2]);
  return perpendicular(0, 4) && perpendicular(0, 8) && perpendicular(4, 8);
}

function* mergeBatches(items) {
  let batch = [], vertices = 0;
  for (const item of items) {
    const geometry = item.geometry;
    const count = Math.max(geometry.index?.count ?? 0, geometry.attributes.position?.count ?? 0);
    if (batch.length && (vertices + count > 32768 || batch.length === 512)) {
      yield batch;
      batch = [];
      vertices = 0;
    }
    batch.push(item);
    vertices += count;
  }
  if (batch.length) yield batch;
}

function pageMatrix(item, x, z) {
  return item.transform.clone().setPosition(
    item.transform.elements[12] - x, item.transform.elements[13], item.transform.elements[14] - z);
}

function* groupByGeometryFormat(items) {
  const byFormat = new Map();
  let work = 0;
  for (const item of items) {
    const geometry = item.geometry;
    let format = item;
    if (!item.keepGeometry) {
      const attrs = geometry.attributes;
      const names = Object.keys(attrs).sort();
      let valid = true;
      let key = geometry.index ? '1' : '0';
      for (let i = 0; i < names.length; i++) {
        const name = names[i];
        const attr = attrs[name];
        if (!attr?.isBufferAttribute || attr.isFloat16BufferAttribute ||
            ((name === 'position' || name === 'normal' || name === 'tangent') && !(attr.array instanceof Float32Array))) {
          valid = false;
          break;
        }
        key += `|${name}:${attr.itemSize}:${attr.normalized ? 1 : 0}:${attr.array.constructor.name}:${attr.gpuType ?? ''}`;
      }
      if (valid) format = key;
    }
    let bucket = byFormat.get(format);
    if (!bucket) { bucket = []; byFormat.set(format, bucket); }
    bucket.push(item);
    if (++work >= 64) { work = 0; yield; }
  }
  return byFormat;
}

const _mergeNormalMatrix = new THREE.Matrix3();

export function* mergePageBatch(items, x, z) {
  const itemCount = items.length;
  if (!itemCount) return null;
  const firstGeom = items[0].geometry;
  const isIndexed = firstGeom.index !== null;
  const firstAttrs = firstGeom.attributes;
  const attrNames = Object.keys(firstAttrs);
  const attrCount = attrNames.length;
  const attrSpecs = [];
  let posSpecIndex = -1;
  let normSpecIndex = -1;
  let tanSpecIndex = -1;
  const copySpecIndices = [];
  for (let a = 0; a < attrCount; a++) {
    const name = attrNames[a];
    const attr = firstAttrs[name];
    if (!attr?.isBufferAttribute || attr.isFloat16BufferAttribute) return null;
    if ((name === 'position' || name === 'normal' || name === 'tangent') &&
        !(attr.array instanceof Float32Array)) {
      return null;
    }
    attrSpecs.push({
      name,
      itemSize: attr.itemSize,
      normalized: attr.normalized,
      ArrayCtor: attr.array.constructor,
      gpuType: attr.gpuType,
    });
    if (name === 'position' && attr.itemSize === 3) posSpecIndex = a;
    else if (name === 'normal' && attr.itemSize === 3) normSpecIndex = a;
    else if (name === 'tangent' && (attr.itemSize === 3 || attr.itemSize === 4)) tanSpecIndex = a;
    else copySpecIndices.push(a);
  }
  if (posSpecIndex === -1) return null;

  let totalVertices = 0;
  let totalIndices = 0;
  for (let idx = 0; idx < itemCount; idx++) {
    const geom = items[idx].geometry;
    if ((geom.index !== null) !== isIndexed) return null;
    const gAttrs = geom.attributes;
    let keyCount = 0;
    for (const _ in gAttrs) keyCount++;
    if (keyCount !== attrCount) return null;
    const pos = gAttrs.position;
    if (!pos) return null;
    const vCount = pos.count;
    for (let a = 0; a < attrCount; a++) {
      const spec = attrSpecs[a];
      const attr = gAttrs[spec.name];
      if (!attr || !attr.isBufferAttribute || attr.isFloat16BufferAttribute ||
          attr.count !== vCount || attr.itemSize !== spec.itemSize ||
          attr.normalized !== spec.normalized || attr.array.constructor !== spec.ArrayCtor ||
          attr.gpuType !== spec.gpuType) {
        return null;
      }
    }
    totalVertices += vCount;
    if (isIndexed) totalIndices += geom.index.count;
  }

  const outArrays = attrSpecs.map(spec => new spec.ArrayCtor(totalVertices * spec.itemSize));
  const outPos = outArrays[posSpecIndex];
  const outNorm = normSpecIndex >= 0 ? outArrays[normSpecIndex] : null;
  const outTan = tanSpecIndex >= 0 ? outArrays[tanSpecIndex] : null;
  const tanItemSize = tanSpecIndex >= 0 ? attrSpecs[tanSpecIndex].itemSize : 0;
  const outIndex = isIndexed ? new (totalVertices > 65535 ? Uint32Array : Uint16Array)(totalIndices) : null;
  const copyCount = copySpecIndices.length;

  let vertexCursor = 0;
  let indexCursor = 0;
  let yieldWork = 0;
  for (let idx = 0; idx < itemCount; idx++) {
    const item = items[idx];
    const geom = item.geometry;
    const gAttrs = geom.attributes;
    const vCount = gAttrs.position.count;
    const e = item.transform.elements;
    const m0 = e[0], m1 = e[1], m2 = e[2], m3 = e[3];
    const m4 = e[4], m5 = e[5], m6 = e[6], m7 = e[7];
    const m8 = e[8], m9 = e[9], m10 = e[10], m11 = e[11];
    const tx = e[12] - x, ty = e[13], tz = e[14] - z, m15 = e[15];
    const isAffine = m3 === 0 && m7 === 0 && m11 === 0 && m15 === 1;
    const isTranslationOnly = isAffine &&
      m0 === 1 && m1 === 0 && m2 === 0 &&
      m4 === 0 && m5 === 1 && m6 === 0 &&
      m8 === 0 && m9 === 0 && m10 === 1;

    // 1. Position (Float32Array, itemSize 3)
    {
      const src = gAttrs.position.array;
      const outOff = vertexCursor * 3;
      const len = vCount * 3;
      if (isTranslationOnly) {
        for (let i = 0; i < len; i += 3) {
          outPos[outOff + i] = src[i] + tx;
          outPos[outOff + i + 1] = src[i + 1] + ty;
          outPos[outOff + i + 2] = src[i + 2] + tz;
        }
      } else if (isAffine) {
        for (let i = 0; i < len; i += 3) {
          const px = src[i], py = src[i + 1], pz = src[i + 2];
          outPos[outOff + i] = m0 * px + m4 * py + m8 * pz + tx;
          outPos[outOff + i + 1] = m1 * px + m5 * py + m9 * pz + ty;
          outPos[outOff + i + 2] = m2 * px + m6 * py + m10 * pz + tz;
        }
      } else {
        for (let i = 0; i < len; i += 3) {
          const px = src[i], py = src[i + 1], pz = src[i + 2];
          const w = 1 / (m3 * px + m7 * py + m11 * pz + m15);
          outPos[outOff + i] = (m0 * px + m4 * py + m8 * pz + tx) * w;
          outPos[outOff + i + 1] = (m1 * px + m5 * py + m9 * pz + ty) * w;
          outPos[outOff + i + 2] = (m2 * px + m6 * py + m10 * pz + tz) * w;
        }
      }
    }

    // 2. Normal (Float32Array, itemSize 3)
    if (outNorm) {
      const src = gAttrs.normal.array;
      const outOff = vertexCursor * 3;
      const len = vCount * 3;
      if (isTranslationOnly) {
        for (let i = 0; i < len; i += 3) {
          const vx = src[i], vy = src[i + 1], vz = src[i + 2];
          const lenSq = vx * vx + vy * vy + vz * vz;
          if (Math.abs(lenSq - 1) <= 1e-6) {
            outNorm[outOff + i] = vx;
            outNorm[outOff + i + 1] = vy;
            outNorm[outOff + i + 2] = vz;
          } else if (lenSq > 0) {
            const inv = 1 / Math.sqrt(lenSq);
            outNorm[outOff + i] = vx * inv;
            outNorm[outOff + i + 1] = vy * inv;
            outNorm[outOff + i + 2] = vz * inv;
          } else {
            outNorm[outOff + i] = 0;
            outNorm[outOff + i + 1] = 0;
            outNorm[outOff + i + 2] = 0;
          }
        }
      } else {
        const ne = _mergeNormalMatrix.getNormalMatrix(item.transform).elements;
        const n0 = ne[0], n1 = ne[1], n2 = ne[2];
        const n3 = ne[3], n4 = ne[4], n5 = ne[5];
        const n6 = ne[6], n7 = ne[7], n8 = ne[8];
        for (let i = 0; i < len; i += 3) {
          const vx = src[i], vy = src[i + 1], vz = src[i + 2];
          const nx = n0 * vx + n3 * vy + n6 * vz;
          const ny = n1 * vx + n4 * vy + n7 * vz;
          const nz = n2 * vx + n5 * vy + n8 * vz;
          const lenSq = nx * nx + ny * ny + nz * nz;
          if (lenSq > 0) {
            const inv = 1 / Math.sqrt(lenSq);
            outNorm[outOff + i] = nx * inv;
            outNorm[outOff + i + 1] = ny * inv;
            outNorm[outOff + i + 2] = nz * inv;
          } else {
            outNorm[outOff + i] = 0;
            outNorm[outOff + i + 1] = 0;
            outNorm[outOff + i + 2] = 0;
          }
        }
      }
    }

    // 3. Tangent (Float32Array, itemSize 3 or 4)
    if (outTan) {
      const src = gAttrs.tangent.array;
      const outOff = vertexCursor * tanItemSize;
      const len = vCount * tanItemSize;
      for (let i = 0; i < len; i += tanItemSize) {
        const vx = src[i], vy = src[i + 1], vz = src[i + 2];
        const dx = m0 * vx + m4 * vy + m8 * vz;
        const dy = m1 * vx + m5 * vy + m9 * vz;
        const dz = m2 * vx + m6 * vy + m10 * vz;
        const lenSq = dx * dx + dy * dy + dz * dz;
        if (lenSq > 0) {
          const inv = 1 / Math.sqrt(lenSq);
          outTan[outOff + i] = dx * inv;
          outTan[outOff + i + 1] = dy * inv;
          outTan[outOff + i + 2] = dz * inv;
        } else {
          outTan[outOff + i] = 0;
          outTan[outOff + i + 1] = 0;
          outTan[outOff + i + 2] = 0;
        }
        if (tanItemSize === 4) outTan[outOff + i + 3] = src[i + 3];
      }
    }

    // 4. All other attributes (bulk typed-array copy)
    for (let c = 0; c < copyCount; c++) {
      const a = copySpecIndices[c];
      const spec = attrSpecs[a];
      const src = gAttrs[spec.name].array;
      const elemCount = vCount * spec.itemSize;
      const outOff = vertexCursor * spec.itemSize;
      if (src.length === elemCount) outArrays[a].set(src, outOff);
      else outArrays[a].set(src.subarray(0, elemCount), outOff);
    }

    if (isIndexed) {
      const srcIdx = geom.index.array;
      const idxCount = geom.index.count;
      for (let j = 0; j < idxCount; j++) {
        outIndex[indexCursor + j] = srcIdx[j] + vertexCursor;
      }
      indexCursor += idxCount;
    }

    vertexCursor += vCount;
    yieldWork += vCount;
    if (yieldWork >= 2048) {
      yieldWork = 0;
      yield;
    }
  }

  const merged = new THREE.BufferGeometry();
  for (let a = 0; a < attrCount; a++) {
    const spec = attrSpecs[a];
    const attr = new THREE.BufferAttribute(outArrays[a], spec.itemSize, spec.normalized);
    if (spec.gpuType !== undefined) attr.gpuType = spec.gpuType;
    merged.setAttribute(spec.name, attr);
  }
  if (isIndexed) {
    merged.setIndex(new THREE.BufferAttribute(outIndex, 1));
  }
  return merged;
}

// Prepare the geometry the owner will draw while the shared page is pending.
// Keep those same buffers through swaps, including pages spanning two owners.
function* prepareStreamingPage(slots, mountMerged) {
  const items = [...slots.values()], first = items[0];
  if (items.length > 1 && !items.every(item =>
    item.geometry === first.geometry && supportsInstancedNormals(item.transform))) {
    const formats = yield* groupByGeometryFormat(items);
    for (const bucket of formats.values()) for (const batch of mergeBatches(bucket)) {
      if (batch.length < 2) continue;
      const { pageX, pageZ } = first;
      const geometry = yield* mergePageBatch(batch, pageX, pageZ);
      if (!geometry) continue; // Incompatible attributes retain independent draws.
      const draw = configureMesh(new THREE.Mesh(geometry, first.material), first);
      mountMerged(draw, pageX, pageZ);
      for (const item of batch) {
        item.sourceMesh.userData.scenicStaticSource = true;
        item.sourceMesh.layers.set(SCENIC_QUERY_LAYER);
        slots.delete(item.slotId);
      }
      const source = batch[0];
      slots.set(source.slotId, { ...source, geometry, sourceMesh: draw, sourceCount: batch.length,
        transform: new THREE.Matrix4().makeTranslation(pageX, 0, pageZ) });
      yield;
    }
  }
  for (const item of slots.values()) item.keepGeometry = true;
}

function* buildPage(page) {
  const group = new THREE.Group();
  const owned = [];
  const items = [];
  let canInstance = true, unbatched = 0;
  for (const slots of page.owners.values()) for (const item of slots.values()) {
    if (items.length && item.geometry !== items[0].geometry) canInstance = false;
    canInstance &&= supportsInstancedNormals(item.transform);
    if (item.material.visible) unbatched += item.sourceCount ?? 1;
    items.push(item);
    yield;
  }
  const first = items[0];
  const local = item => pageMatrix(item, page.x, page.z);
  let complete = false;
  try {
    if (items.length > 1 && canInstance) {
      const mesh = configureMesh(new THREE.InstancedMesh(first.geometry, first.material, items.length), first);
      owned.push(mesh);
      mesh.boundingSphere = new THREE.Sphere();
      if (!first.geometry.boundingSphere) first.geometry.computeBoundingSphere();
      const bound = new THREE.Sphere();
      for (const [index, item] of items.entries()) {
        const matrix = local(item);
        mesh.setMatrixAt(index, matrix);
        mesh.boundingSphere.union(bound.copy(first.geometry.boundingSphere).applyMatrix4(matrix));
        yield;
      }
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    } else {
      const byFormat = yield* groupByGeometryFormat(items);
      // Bound the non-interruptible Three.js merge. Large individual meshes
      // keep their original buffer rather than copying it into a giant page.
      for (const bucket of byFormat.values()) for (const compatible of mergeBatches(bucket)) {
        if (compatible.length === 1) {
          const item = compatible[0];
          const mesh = makeMesh(item);
          mesh.matrix.copy(local(item));
          group.add(mesh);
          yield;
          continue;
        }
        const geometry = yield* mergePageBatch(compatible, page.x, page.z);
        if (!geometry) throw new Error('Incompatible render page geometry');
        owned.push(geometry);
        geometry.computeBoundingSphere();
        group.add(configureMesh(new THREE.Mesh(geometry, first.material), first));
      }
    }
    complete = true;
    return { group, owned, items, owners: new Set(page.owners.keys()), unbatched };
  } finally {
    if (!complete) owned.forEach(resource => resource.dispose());
  }
}

/** Supply visible instances only. Source geometry/material stay caller-owned and
 * immutable while referenced by a static page. Independent object transforms
 * remain live relative to their world anchor. */
export function createRenderPages({ enabled = true, scheduler, maxPagesPerFrame = 2, prepareUpload, onSwap } = {}) {
  if (!Number.isSafeInteger(maxPagesPerFrame) || maxPagesPerFrame < 1) throw new RangeError('Invalid frame page limit');
  const root = new THREE.Group();
  const independent = new THREE.Group();
  root.add(independent);
  const pages = new Map();
  const dirty = new Set();
  const emptyDirty = new Set();
  const owners = new Map();
  const attachedObjects = new Map();
  let ox = 0;
  let oz = 0;
  let version = 0;
  const pageTask = Symbol('render page rebuild');
  let scheduled = false, frameId, frameCount = 0;
  const retiringOwners = new Map();

  function drainEmptyDirtyPages(deadline = Infinity, now = () => 0) {
    if (!emptyDirty.size) return 0;
    let emptied = 0;
    for (const key of emptyDirty) {
      emptyDirty.delete(key);
      dirty.delete(key);
      const page = pages.get(key);
      if (!page || page.owners.size) continue;
      page.candidate = page.uploads = null;
      swapPage(key, page, undefined, true);
      emptied++;
      if (Number.isFinite(deadline) && now() >= deadline) break;
    }
    if (emptied) onSwap?.();
    return emptied;
  }

  function schedule() {
    if (!scheduler || scheduled || !dirty.size) return;
    scheduled = true;
    scheduler.enqueueTask({
      id: pageTask, kind: 'chunk-pageRebuild', priority: 'visible', estimatedMs: 0.2,
      onCancel(error) {
        scheduled = false;
        if (!error) return;
        const key = dirty.values().next().value, page = pages.get(key);
        if (!page) return;
        abandonCandidate(page);
        // Allocation can fail while replacing a page. Its original source
        // meshes are still drawable and owners awaiting retirement can release.
        if (!page.owners.size || page.rendered?.items.every(item => item.sourceMesh)) {
          swapPage(key, page);
        }
        dirty.delete(key);
        emptyDirty.delete(key);
        console.warn('Render page preparation failed', key, error);
        schedule();
      },
      step(ctx) {
        if (frameId !== ctx.frameId) { frameId = ctx.frameId; frameCount = 0; }
        if (ctx.now() >= ctx.deadline) {
          ctx.defer();
          return 'continue';
        }
        // Empty-page teardowns do zero geometry merging or GPU upload; drain
        // them within a tight time slice without consuming maxPagesPerFrame.
        if (emptyDirty.size) {
          drainEmptyDirtyPages(Math.min(ctx.deadline, ctx.now() + 1.5), ctx.now);
          if (!dirty.size) {
            scheduled = false;
            return 'done';
          }
        }
        if (frameCount >= maxPagesPerFrame || ctx.now() >= ctx.deadline) {
          ctx.defer();
          return 'continue';
        }
        frameCount += commitDirtyPages({ maxPagesPerFrame: 1, deadline: Math.min(ctx.deadline, ctx.now() + .5), now: ctx.now, ctx });
        if (dirty.size) return 'continue';
        scheduled = false;
        return 'done';
      },
    });
  }

  function replaceOwner(ownerId, items, prepared) {
    const previous = owners.get(ownerId);
    const next = prepared ?? { pages: new Map(), handles: new Map(), mutable: false };
    for (const item of prepared ? [] : items) {
      next.mutable ||= item.domain === 'mutable-slot';
      if (item.key !== null) {
        if (!next.pages.has(item.key)) next.pages.set(item.key, new Map());
        next.pages.get(item.key).set(item.slotId, item);
      } else {
        const anchor = new THREE.Group();
        anchor.position.copy(item.position);
        const object = item.object ?? makeMesh(item);
        if (!item.object) {
          if (item.renderMatrix) object.matrix.copy(item.renderMatrix);
          else {
            object.matrix.identity();
            object.matrixAutoUpdate = true;
          }
        }
        next.handles.set(item.slotId, { anchor, object, external: Boolean(item.object) });
      }
    }
    for (const key of new Set([...(previous?.pages.keys() ?? []), ...next.pages.keys()])) {
      const before = previous?.pages.get(key);
      const after = next.pages.get(key);
      if (before && after && before.size === after.size && [...after].every(([id, item]) => {
        const old = before.get(id);
        return old?.geometry === item.geometry && old.transform.equals(item.transform);
      })) continue;
      if (!pages.has(key)) {
        const item = after.values().next().value;
        pages.set(key, { x: item.pageX, z: item.pageZ, pageKey: item.pageKey, owners: new Map() });
      }
      const page = pages.get(key);
      abandonCandidate(page);
      if (after) {
        page.owners.set(ownerId, after);
        emptyDirty.delete(key);
      } else {
        page.owners.delete(ownerId);
        if (!page.owners.size) emptyDirty.add(key);
      }
      dirty.add(key);
    }
    for (const { anchor, object, external } of previous?.handles.values() ?? []) {
      anchor.removeFromParent();
      anchor.remove(object);
      if (external) attachedObjects.delete(object);
    }
    for (const { anchor, object, external } of next.handles.values()) {
      anchor.add(object);
      independent.add(anchor);
      if (external) attachedObjects.set(object, ownerId);
    }
    if (items.length) owners.set(ownerId, next);
    else owners.delete(ownerId);
    schedule();
    return new Map([...next.handles].map(([id, { anchor, object }]) => [id, { anchor, object }]));
  }

  function abandonCandidate(page) {
    page.build?.return();
    page.build = null;
    page.candidate?.owned.forEach(resource => resource.dispose());
    page.candidate = page.uploads = null;
  }

  function upsertOwner(ownerId, items) {
    if (ownerId == null) throw new TypeError('Render owner required');
    const visible = [];
    const slotIds = new Set();
    const objects = new Set();
    items.forEach((item, index) => {
      if (item.visible === false) return;
      const prepared = prepareItem(item, index, enabled);
      if (slotIds.has(prepared.slotId)) throw new Error('Duplicate owner slot');
      slotIds.add(prepared.slotId);
      const { object } = prepared;
      if (object) {
        if (!object.isObject3D || objects.has(object) ||
            (object.parent && attachedObjects.get(object) !== ownerId)) {
          throw new Error('Render object must belong exclusively to this owner');
        }
        objects.add(object);
      } else if (!prepared.geometry?.isBufferGeometry || !prepared.material) {
        throw new TypeError('Visible render item requires an object or geometry and material');
      }
      visible.push(prepared);
    });
    return replaceOwner(ownerId, visible);
  }

  function commitDirtyPages({ maxPagesPerFrame = Infinity, deadline = Infinity, now = () => 0, ctx } = {}) {
    if (maxPagesPerFrame !== Infinity && (!Number.isInteger(maxPagesPerFrame) || maxPagesPerFrame < 0)) {
      throw new RangeError('Invalid page commit budget');
    }
    if (maxPagesPerFrame === 0) return 0;
    if (!ctx && emptyDirty.size) {
      drainEmptyDirtyPages(deadline, now);
    }
    let committed = 0;
    for (const key of dirty) {
      if (committed >= maxPagesPerFrame) break;
      const page = pages.get(key);
      if (!page.owners.size) {
        emptyDirty.delete(key);
        dirty.delete(key);
        page.candidate = page.uploads = null;
        swapPage(key, page, undefined);
        continue;
      }
      let next = page.candidate;
      if (!next) {
        page.build ??= buildPage(page);
        let result;
        do { result = page.build.next(); } while (!result.done && now() < deadline);
        if (!result.done) break;
        next = page.candidate = result.value;
        page.build = null;
        if (ctx) {
          page.uploads = prepareUpload?.(next);
          if (page.uploads?.pending) {
            ctx.setKind('chunk-upload');
            break;
          }
        }
      }
      if (ctx && page.uploads?.pending) {
        page.uploads.step(ctx);
        if (!page.uploads.pending) ctx.setKind('chunk-pageRebuild');
        break;
      }
      page.candidate = page.uploads = null;
      swapPage(key, page, next);
      dirty.delete(key);
      committed++;
    }
    return committed;
  }

  function swapPage(key, page, next, deferOnSwap = false) {
    const previous = page.rendered;
    if (next) {
      next.group.position.set(page.x - ox, 0, page.z - oz);
      root.add(next.group);
    } else if (!page.owners.size) pages.delete(key);
    previous?.group.removeFromParent();
    for (const item of previous?.items ?? []) if (item.sourceMesh) item.sourceMesh.layers.mask = item.layerMask;
    for (const item of next?.items ?? []) if (item.sourceMesh) {
      item.sourceMesh.userData.scenicStaticSource = true;
      item.sourceMesh.layers.set(SCENIC_QUERY_LAYER);
    }
    page.rendered = next;
    page.version = ++version;
    previous?.owned.forEach(resource => resource.dispose());
    for (const owner of previous?.owners ?? []) {
      const retiring = retiringOwners.get(owner);
      if (retiring && --retiring.remaining === 0) {
        retiringOwners.delete(owner);
        retiring.release();
      }
    }
    if (!deferOnSwap) onSwap?.();
  }

  return {
    root, upsertOwner, commitDirtyPages,
    flushEmptyPages: ({ deadline = Infinity, now = () => 0 } = {}) => drainEmptyDirtyPages(deadline, now),
    prepareStaticOwner(items, onIndependent, mountMerged) {
      const next = { pages: new Map(), handles: new Map(), mutable: false };
      return (function* () {
        for (const [index, source] of items.entries()) {
          const item = prepareItem(source, index, enabled);
          if (item.key === null) {
            // These sources retain the original scene mesh and its draw state.
            onIndependent?.(item);
            continue;
          }
          if (!next.pages.has(item.key)) next.pages.set(item.key, new Map());
          next.pages.get(item.key).set(item.slotId, item);
          yield;
        }
        if (mountMerged) for (const slots of next.pages.values()) yield* prepareStreamingPage(slots, mountMerged);
        return owner => replaceOwner(owner, items, next);
      })();
    },
    // Use the aggregate signature as identity and only intersecting caster
    // records when computing a static shadow cache key.
    getCommittedPages() {
      return [...pages].flatMap(([key, page]) => page.rendered ? [{
        key, pageKey: page.pageKey, version: page.version, root: page.rendered.group,
        castShadow: page.rendered.group.children.some(child => child.castShadow),
      }] : []);
    },
    removeOwner: ownerId => replaceOwner(ownerId, []),
    afterLastPage(owner, release) {
      let remaining = 0;
      for (const page of pages.values()) if (page.rendered?.owners.has(owner)) remaining++;
      if (remaining) retiringOwners.set(owner, { remaining, release });
      else release();
    },
    setOriginOffset(x, z) {
      if (![x, z].every(Number.isFinite)) throw new TypeError('Invalid render origin');
      ox = x;
      oz = z;
      independent.position.set(-ox, 0, -oz);
      for (const page of pages.values()) page.rendered?.group.position.set(page.x - ox, 0, page.z - oz);
    },
    getStats() {
      let pageCount = 0;
      let estimatedDrawCalls = drawCalls(independent);
      let unbatchedDrawCalls = estimatedDrawCalls;
      for (const { rendered } of pages.values()) {
        if (!rendered) continue;
        pageCount++;
        estimatedDrawCalls += drawCalls(rendered.group);
        if (rendered.group.visible) unbatchedDrawCalls += rendered.unbatched;
      }
      let mutableOwners = 0;
      for (const owner of owners.values()) mutableOwners += Number(owner.mutable);
      return { pageCount, dirtyPages: dirty.size, estimatedDrawCalls, unbatchedDrawCalls, mutableOwners };
    },
    dispose() {
      for (const ownerId of owners.keys()) replaceOwner(ownerId, []);
      scheduler?.cancelTask(pageTask);
      commitDirtyPages();
    },
  };
}
