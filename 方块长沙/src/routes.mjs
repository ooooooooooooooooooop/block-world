const pointOf = (node) => ({ x: node.x, y: node.y, z: node.z, ...(node.spaceId?{spaceId:node.spaceId,level:node.level}:{}), ...(node.network?{network:node.network}:{}) });
const horizontalDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const finiteY = (p) => p && p.y != null && Number.isFinite(Number(p.y));
const CELL_SIZE = 128;
const EDGE_SAMPLE_STEP = CELL_SIZE / 2;
const DENSE_GRID_MAX_CELLS = 524288;

function cellKey(ix, iz) { return `${ix}_${iz}`; }

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function hashNumId(id, mask) {
  const lo = id | 0;
  const hi = Math.floor(id / 4294967296) | 0;
  let h = lo ^ hi;
  if (id !== Math.trunc(id)) {
    h ^= Math.round((id - Math.trunc(id)) * 1e9) | 0;
  }
  h = Math.imul(h, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  return (h ^ (h >>> 13)) & mask;
}

function encodeCellPair(ix, iz) {
  // Pack two signed 26-bit cell indices losslessly into an exact float64 integer (<= 2^53).
  return (ix + 33554432) * 67108864 + (iz + 33554432);
}

function decodeCellPair(encoded) {
  const iz = (encoded % 67108864) - 33554432;
  const ix = Math.floor(encoded / 67108864) - 33554432;
  return [ix, iz];
}

function hashCellPair(ix, iz, mask) {
  let h = Math.imul(ix | 0, 0x9e3779b1) ^ Math.imul(iz | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0xc2b2ae35);
  return (h ^ (h >>> 15)) & mask;
}

/** Cooperative generator variant of buildSpatialGrid so buildGraphAsync keeps slices bounded. */
function* buildSpatialGridWork(edgeCount, edgeFrom, edgeTo, getX, getZ, canYield) {
  if (edgeCount === 0) {
    return {
      gridMode: 'dense',
      minCX: 0, minCZ: 0, gridW: 0, gridH: 0,
      gridHead: new Int32Array(1),
      gridEdges: new Int32Array(0),
      gridNonEmptyCells: 0,
    };
  }
  let minCX = Infinity, maxCX = -Infinity, minCZ = Infinity, maxCZ = -Infinity;
  for (let e = 0; e < edgeCount; e++) {
    if (canYield && (e & 8191) === 8191) yield;
    const u = edgeFrom[e], v = edgeTo[e];
    const ax = getX(u), az = getZ(u), bx = getX(v), bz = getZ(v);
    const cx0 = Math.floor(ax / CELL_SIZE), cz0 = Math.floor(az / CELL_SIZE);
    const cx1 = Math.floor(bx / CELL_SIZE), cz1 = Math.floor(bz / CELL_SIZE);
    if (cx0 < minCX) minCX = cx0;
    if (cx0 > maxCX) maxCX = cx0;
    if (cx1 < minCX) minCX = cx1;
    if (cx1 > maxCX) maxCX = cx1;
    if (cz0 < minCZ) minCZ = cz0;
    if (cz0 > maxCZ) maxCZ = cz0;
    if (cz1 < minCZ) minCZ = cz1;
    if (cz1 > maxCZ) maxCZ = cz1;
  }
  // Pad by 1 cell to guard against 1-ULP boundary rounding of ax + dx * t.
  minCX -= 1; maxCX += 1; minCZ -= 1; maxCZ += 1;
  const gridW = maxCX - minCX + 1;
  const gridH = maxCZ - minCZ + 1;
  const totalCells = gridW * gridH;

  if (Number.isSafeInteger(totalCells) && totalCells > 0 && totalCells <= DENSE_GRID_MAX_CELLS) {
    const counts = new Int32Array(totalCells);
    for (let e = 0; e < edgeCount; e++) {
      if (canYield && (e & 4095) === 4095) yield;
      const u = edgeFrom[e], v = edgeTo[e];
      const ax = getX(u), az = getZ(u);
      const dx = getX(v) - ax, dz = getZ(v) - az;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / EDGE_SAMPLE_STEP));
      let lastCell = -1;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const ix = Math.floor((ax + dx * t) / CELL_SIZE) - minCX;
        const iz = Math.floor((az + dz * t) / CELL_SIZE) - minCZ;
        const cell = iz * gridW + ix;
        if (cell !== lastCell) {
          counts[cell]++;
          lastCell = cell;
        }
      }
    }
    const gridHead = new Int32Array(totalCells + 1);
    let nonEmpty = 0;
    for (let c = 0; c < totalCells; c++) {
      if (counts[c] > 0) nonEmpty++;
      gridHead[c + 1] = gridHead[c] + counts[c];
    }
    const gridEdges = new Int32Array(gridHead[totalCells]);
    const cursor = gridHead.slice(0, totalCells);
    for (let e = 0; e < edgeCount; e++) {
      if (canYield && (e & 4095) === 4095) yield;
      const u = edgeFrom[e], v = edgeTo[e];
      const ax = getX(u), az = getZ(u);
      const dx = getX(v) - ax, dz = getZ(v) - az;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / EDGE_SAMPLE_STEP));
      let lastCell = -1;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const ix = Math.floor((ax + dx * t) / CELL_SIZE) - minCX;
        const iz = Math.floor((az + dz * t) / CELL_SIZE) - minCZ;
        const cell = iz * gridW + ix;
        if (cell !== lastCell) {
          gridEdges[cursor[cell]++] = e;
          lastCell = cell;
        }
      }
    }
    return { gridMode: 'dense', minCX, minCZ, gridW, gridH, gridHead, gridEdges, gridNonEmptyCells: nonEmpty };
  }

  // Sparse open-addressed integer cell hash table (for extreme synthetic coordinate spans).
  const buckets = new Map();
  let totalRefs = 0;
  for (let e = 0; e < edgeCount; e++) {
    if (canYield && (e & 4095) === 4095) yield;
    const u = edgeFrom[e], v = edgeTo[e];
    const ax = getX(u), az = getZ(u);
    const dx = getX(v) - ax, dz = getZ(v) - az;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / EDGE_SAMPLE_STEP));
    let lastKey = NaN;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ix = Math.floor((ax + dx * t) / CELL_SIZE);
      const iz = Math.floor((az + dz * t) / CELL_SIZE);
      const ck = encodeCellPair(ix, iz);
      if (ck !== lastKey) {
        lastKey = ck;
        let list = buckets.get(ck);
        if (!list) buckets.set(ck, list = []);
        list.push(e);
        totalRefs++;
      }
    }
  }
  const nonEmpty = buckets.size;
  const cap = nextPow2(Math.max(8, Math.ceil(nonEmpty * 1.6)));
  const mask = cap - 1;
  const gridCellKeys = new Float64Array(cap);
  const gridCellHead = new Int32Array(cap).fill(-1);
  const gridCellLen = new Int32Array(cap);
  const gridEdges = new Int32Array(totalRefs);
  let writePos = 0;
  for (const [ck, list] of buckets) {
    const [ix, iz] = decodeCellPair(ck);
    let slot = hashCellPair(ix, iz, mask);
    while (gridCellHead[slot] !== -1) slot = (slot + 1) & mask;
    gridCellKeys[slot] = ck;
    gridCellHead[slot] = writePos;
    gridCellLen[slot] = list.length;
    for (let i = 0; i < list.length; i++) gridEdges[writePos++] = list[i];
  }
  return { gridMode: 'sparse', gridCellKeys, gridCellHead, gridCellLen, gridCellMask: mask, gridEdges, gridNonEmptyCells: nonEmpty };
}

/** Build a compact CSR 2D spatial edge grid (dense when bounding box fits, sparse integer hash otherwise). */
function buildSpatialGrid(edgeCount, edgeFrom, edgeTo, getX, getZ) {
  const work = buildSpatialGridWork(edgeCount, edgeFrom, edgeTo, getX, getZ, false);
  let step;
  do { step = work.next(); } while (!step.done);
  return step.value;
}

function computeConnectedComponents(nodeCount, edgeCount, edgeFrom, edgeTo) {
  const parent = new Int32Array(nodeCount);
  const rank = new Uint8Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) parent[i] = i;
  for (let e = 0; e < edgeCount; e++) {
    let a = edgeFrom[e], b = edgeTo[e];
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    while (parent[b] !== b) { parent[b] = parent[parent[b]]; b = parent[b]; }
    if (a !== b) {
      if (rank[a] < rank[b]) parent[a] = b;
      else if (rank[a] > rank[b]) parent[b] = a;
      else { parent[b] = a; rank[a]++; }
    }
  }
  const rootToComp = new Int32Array(nodeCount).fill(-1);
  const compId = new Int32Array(nodeCount);
  let compCount = 0;
  for (let i = 0; i < nodeCount; i++) {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    let cid = rootToComp[r];
    if (cid === -1) rootToComp[r] = cid = compCount++;
    compId[i] = cid;
  }
  const compSize = new Int32Array(compCount);
  for (let i = 0; i < nodeCount; i++) compSize[compId[i]]++;
  return { compId, compSize };
}

function makeScratch(nodeCap, baseEdgeCap, localEdgeCap) {
  const heapCap = Math.min(Math.max(nodeCap, 1024), 4096);
  return {
    inUse: false,
    nodeCap,
    baseEdgeCap,
    localEdgeCap,
    dist: new Float64Array(nodeCap),
    prevNode: new Int32Array(nodeCap),
    prevEdge: new Int32Array(nodeCap),
    seenGen: new Uint32Array(nodeCap),
    gen: 0,
    edgeStamp: new Uint32Array(Math.max(baseEdgeCap, 1)),
    eStamp: 0,
    localEdgeStamp: new Uint32Array(Math.max(localEdgeCap, 1)),
    leStamp: 0,
    heapNode: new Int32Array(heapCap),
    heapF: new Float64Array(heapCap),
    heapG: new Float64Array(heapCap),
  };
}

function ensureScratchCapacity(scratch, nodeCount, baseEdgeCount, localEdgeCount) {
  if (scratch.nodeCap < nodeCount) {
    const cap = Math.max(nodeCount + 4096, scratch.nodeCap * 2);
    scratch.nodeCap = cap;
    scratch.dist = new Float64Array(cap);
    scratch.prevNode = new Int32Array(cap);
    scratch.prevEdge = new Int32Array(cap);
    scratch.seenGen = new Uint32Array(cap);
    scratch.gen = 0;
  }
  if (scratch.baseEdgeCap < baseEdgeCount) {
    scratch.baseEdgeCap = baseEdgeCount;
    scratch.edgeStamp = new Uint32Array(Math.max(baseEdgeCount, 1));
    scratch.eStamp = 0;
  }
  if (scratch.localEdgeCap < localEdgeCount) {
    const cap = Math.max(localEdgeCount + 512, scratch.localEdgeCap * 2);
    scratch.localEdgeCap = cap;
    scratch.localEdgeStamp = new Uint32Array(cap);
    scratch.leStamp = 0;
  }
}

function nextGen(scratch) {
  if (scratch.gen >= 0xfffffffe) {
    scratch.seenGen.fill(0);
    scratch.gen = 0;
  }
  return ++scratch.gen;
}

function nextEdgeStamp(scratch) {
  if (scratch.eStamp >= 0xfffffffe) {
    scratch.edgeStamp.fill(0);
    scratch.eStamp = 0;
  }
  return ++scratch.eStamp;
}

function nextLocalEdgeStamp(scratch) {
  if (scratch.leStamp >= 0xfffffffe) {
    scratch.localEdgeStamp.fill(0);
    scratch.leStamp = 0;
  }
  return ++scratch.leStamp;
}

function makeLazyEdgesProxy(totalEdges, getEdgeObj, onCacheInsert) {
  const cache = new Map();
  let materialized = null;
  const target = new Array(totalEdges);
  const getAt = (idx) => {
    if (materialized) return materialized[idx];
    let obj = cache.get(idx);
    if (!obj) {
      obj = getEdgeObj(idx);
      cache.set(idx, obj);
      if (onCacheInsert) onCacheInsert(idx, obj);
    }
    return obj;
  };
  const materialize = () => {
    if (materialized) return materialized;
    for (let i = 0; i < totalEdges; i++) target[i] = cache.get(i) ?? getEdgeObj(i);
    cache.clear();
    materialized = target;
    return materialized;
  };
  const arrayMethods = new Set([
    'filter', 'map', 'find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'forEach', 'reduce', 'reduceRight', 'slice', 'concat', 'includes', 'indexOf', 'lastIndexOf', 'flatMap', 'at', 'entries', 'keys', 'values', 'toReversed', 'toSorted',
  ]);
  const mutatingMethods = new Set([
    'push', 'pop', 'shift', 'unshift', 'splice', 'reverse', 'sort', 'fill', 'copyWithin',
  ]);
  const proxy = new Proxy(target, {
    get(t, prop, receiver) {
      if (materialized) return Reflect.get(materialized, prop, materialized);
      if (prop === 'length') return totalEdges;
      if (typeof prop === 'string') {
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0 && idx < totalEdges && String(idx) === prop) {
          return getAt(idx);
        }
        if (prop === 'toJSON') return () => materialize();
        if (mutatingMethods.has(prop)) {
          materialize();
          return Reflect.get(materialized, prop, materialized);
        }
        if (arrayMethods.has(prop)) {
          return (...args) => Array.prototype[prop].apply(proxy, args);
        }
      }
      if (prop === Symbol.iterator) {
        return function* () {
          for (let i = 0; i < totalEdges; i++) yield getAt(i);
        };
      }
      return Reflect.get(t, prop, receiver);
    },
    set(t, prop, value, receiver) {
      if (materialized) return Reflect.set(materialized, prop, value, materialized);
      if (typeof prop === 'string') {
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0 && idx < totalEdges && String(idx) === prop) {
          cache.set(idx, value);
          if (onCacheInsert) onCacheInsert(idx, value);
          return true;
        }
      }
      return Reflect.set(t, prop, value, receiver);
    },
    has(t, prop) {
      if (materialized) return prop in materialized;
      if (typeof prop === 'string') {
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0 && idx < totalEdges && String(idx) === prop) return true;
      }
      return prop in t;
    },
    ownKeys(t) {
      materialize();
      return Reflect.ownKeys(t);
    },
    getOwnPropertyDescriptor(t, prop) {
      if (!materialized && typeof prop === 'string') {
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0 && idx < totalEdges && String(idx) === prop) {
          return { value: getAt(idx), writable: true, enumerable: true, configurable: true };
        }
      }
      return Reflect.getOwnPropertyDescriptor(materialized ?? t, prop);
    },
  });
  return {
    proxy,
    cache,
    getCached: (idx) => (materialized ? materialized[idx] : cache.get(idx)),
    hasAnyCached: () => Boolean(materialized) || cache.size > 0,
    isMaterialized: () => Boolean(materialized),
  };
}

function attachGraphCompatViews(graph) {
  let nodesView = null;
  let nodesDefaultGet = null;
  let adjView = null;
  let adjDefaultGet = null;
  let edgesState = null;
  let edgeGridView = null;

  graph._isNodesPatched = () => Boolean(nodesView && nodesView.get !== nodesDefaultGet);
  graph._isAdjacencyPatched = () => Boolean(adjView && adjView.get !== adjDefaultGet);
  graph._getCachedEdgeObj = (edgeId) => edgesState?.getCached(edgeId) ?? null;
  graph._hasExternalEdgeViews = () => Boolean(edgesState?.hasAnyCached());
  graph._getCachedEdgeEntries = () => {
    if (!edgesState) return null;
    if (edgesState.isMaterialized()) return edgesState.proxy;
    return edgesState.cache.values();
  };

  Object.defineProperty(graph, 'nodes', {
    enumerable: true,
    configurable: true,
    get() {
      if (!nodesView) {
        const defaultGet = (id) => {
          const idx = graph._lookupNodeIdx(id);
          return idx >= 0 ? graph._getNodeObj(idx) : undefined;
        };
        nodesDefaultGet = defaultGet;
        nodesView = {
          get size() { return graph.nodeCount; },
          has(id) { return graph._lookupNodeIdx(id) >= 0; },
          get: defaultGet,
          *keys() {
            for (let i = 0; i < graph.nodeCount; i++) yield graph._getNodeId(i);
          },
          *values() {
            for (let i = 0; i < graph.nodeCount; i++) yield graph._getNodeObj(i);
          },
          *entries() {
            for (let i = 0; i < graph.nodeCount; i++) yield [graph._getNodeId(i), graph._getNodeObj(i)];
          },
          [Symbol.iterator]() { return this.entries(); },
          forEach(fn, thisArg) {
            for (let i = 0; i < graph.nodeCount; i++) {
              fn.call(thisArg, graph._getNodeObj(i), graph._getNodeId(i), this);
            }
          },
        };
      }
      return nodesView;
    },
  });

  Object.defineProperty(graph, 'adjacency', {
    enumerable: true,
    configurable: true,
    get() {
      if (!adjView) {
        const defaultGet = (id) => {
          const idx = graph._lookupNodeIdx(id);
          return idx >= 0 ? graph._getAdjList(idx) : undefined;
        };
        adjDefaultGet = defaultGet;
        adjView = {
          get size() { return graph.nodeCount; },
          has(id) { return graph._lookupNodeIdx(id) >= 0; },
          get: defaultGet,
          *keys() {
            for (let i = 0; i < graph.nodeCount; i++) yield graph._getNodeId(i);
          },
          *values() {
            for (let i = 0; i < graph.nodeCount; i++) yield graph._getAdjList(i);
          },
          *entries() {
            for (let i = 0; i < graph.nodeCount; i++) yield [graph._getNodeId(i), graph._getAdjList(i)];
          },
          [Symbol.iterator]() { return this.entries(); },
          forEach(fn, thisArg) {
            for (let i = 0; i < graph.nodeCount; i++) {
              fn.call(thisArg, graph._getAdjList(i), graph._getNodeId(i), this);
            }
          },
        };
      }
      return adjView;
    },
  });

  Object.defineProperty(graph, 'edges', {
    enumerable: true,
    configurable: true,
    get() {
      if (!edgesState) {
        edgesState = makeLazyEdgesProxy(graph.edgeCount, (idx) => graph._materializeEdgeObj(idx));
      }
      return edgesState.proxy;
    },
  });

  Object.defineProperty(graph, 'edgeGrid', {
    enumerable: true,
    configurable: true,
    get() {
      if (!edgeGridView) {
        const map = new Map();
        const addEdgeToLegacyGrid = (edgeObj) => {
          const dx = edgeObj.to.x - edgeObj.from.x, dz = edgeObj.to.z - edgeObj.from.z;
          const length = Math.hypot(dx, dz);
          const steps = Math.max(1, Math.ceil(length / EDGE_SAMPLE_STEP));
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const ix = Math.floor((edgeObj.from.x + dx * t) / CELL_SIZE);
            const iz = Math.floor((edgeObj.from.z + dz * t) / CELL_SIZE);
            const key = cellKey(ix, iz);
            let bucket = map.get(key);
            if (!bucket) map.set(key, bucket = new Set());
            bucket.add(edgeObj);
          }
        };
        const edgesProxy = graph.edges;
        for (let e = 0; e < graph.edgeCount; e++) addEdgeToLegacyGrid(edgesProxy[e]);
        edgeGridView = map;
      }
      return edgeGridView;
    },
  });
}

function createCsrGraphObject(fields) {
  const graph = {
    _isCsr: true,
    _isOverlay: false,
    ...fields,
    _scratchPool: [],
  };

  graph._acquireScratch = function (nodeCount, baseEdgeCount, localEdgeCount = 0) {
    const pool = this._scratchPool;
    for (let i = 0; i < pool.length; i++) {
      const s = pool[i];
      if (!s.inUse) {
        s.inUse = true;
        ensureScratchCapacity(s, nodeCount, baseEdgeCount, localEdgeCount);
        return s;
      }
    }
    const s = makeScratch(Math.max(nodeCount + 4096, 16), Math.max(baseEdgeCount, 1), Math.max(localEdgeCount, 1));
    s.inUse = true;
    if (pool.length < 2) pool.push(s);
    return s;
  };
  graph._releaseScratch = function (scratch) {
    if (scratch) scratch.inUse = false;
  };

  graph._lookupNodeIdx = function (id) {
    if (typeof id === 'number') {
      if (!Number.isFinite(id) || this.nodeCount === 0) return -1;
      const norm = id === 0 ? 0 : id;
      const keys = this.idHashKeys, vals = this.idHashVals, mask = this.idHashMask;
      let slot = hashNumId(norm, mask);
      while (true) {
        const v = vals[slot];
        if (v === -1) return -1;
        if (keys[slot] === norm) return v;
        slot = (slot + 1) & mask;
      }
    }
    return this.strIdToIdx ? (this.strIdToIdx.get(id) ?? -1) : -1;
  };

  graph._getNodeId = function (idx) {
    const nid = this.nodeNumIds[idx];
    if (nid === nid) return nid; // not NaN
    return this.nodeStrIds.get(idx);
  };

  graph._getNodeX = function (idx) { return this.nodeX[idx]; };
  graph._getNodeY = function (idx) { return this.nodeY[idx]; };
  graph._getNodeZ = function (idx) { return this.nodeZ[idx]; };

  graph._getNodeObj = function (idx) {
    const id = this._getNodeId(idx);
    const meta = this.nodeMeta ? this.nodeMeta.get(idx) : null;
    if (meta) return { ...meta, id, x: this.nodeX[idx], y: this.nodeY[idx], z: this.nodeZ[idx] };
    return { id, x: this.nodeX[idx], y: this.nodeY[idx], z: this.nodeZ[idx] };
  };

  graph._materializeEdgeObj = function (edgeIdx) {
    const u = this.edgeFrom[edgeIdx], v = this.edgeTo[edgeIdx];
    const from = this._getNodeObj(u);
    const to = this._getNodeObj(v);
    const meta = this.edgeMeta ? this.edgeMeta.get(edgeIdx) : null;
    const rev = (this.edgeFlags[edgeIdx] & 2) !== 0;
    if (meta) {
      return { ...meta, id: edgeIdx, from, to, fromId: from.id, toId: to.id, distance: this.edgeDist[edgeIdx], forward: true, reverse: rev };
    }
    return { id: edgeIdx, from, to, fromId: from.id, toId: to.id, distance: this.edgeDist[edgeIdx], forward: true, reverse: rev };
  };

  graph._getEdgeObj = function (edgeIdx) {
    const cached = this._getCachedEdgeObj(edgeIdx);
    if (cached) return cached;
    return this._materializeEdgeObj(edgeIdx);
  };

  graph._getAdjList = function (idx) {
    const out = [];
    const start = this.adjHead[idx], end = this.adjHead[idx + 1];
    for (let k = start; k < end; k++) {
      const packed = this.adjEdge[k];
      const edgeId = packed >>> 1;
      const forward = (packed & 1) !== 0;
      const toIdx = this.adjTo[k];
      out.push({ id: this._getNodeId(toIdx), distance: this.edgeDist[edgeId], edgeId, forward });
    }
    return out;
  };

  graph._getCompId = function (idx) { return this.compId[idx]; };
  graph._getCompSize = function (cid) { return this.compSize[cid] ?? 1; };

  attachGraphCompatViews(graph);
  return graph;
}

/** Build a compact CSR TypedArray graph using only explicitly supplied road nodes and edges. */
function* graphConstruction(graphData, canYield = true) {
  const rawNodes = graphData?.nodes ?? [];
  const rawEdges = graphData?.edges ?? [];
  const nCap = rawNodes.length;
  const hashCap = nextPow2(Math.max(8, Math.ceil(nCap * 1.6)));
  const idHashMask = hashCap - 1;
  const idHashKeys = new Float64Array(hashCap);
  const idHashVals = new Int32Array(hashCap).fill(-1);

  const nodeNumIds = new Float64Array(nCap);
  const nodeX = new Float64Array(nCap);
  const nodeY = new Float64Array(nCap);
  const nodeZ = new Float64Array(nCap);
  let nodeStrIds = null;
  let strIdToIdx = null;
  let nodeMeta = null;

  const lookupNum = (norm) => {
    let slot = hashNumId(norm, idHashMask);
    while (true) {
      const v = idHashVals[slot];
      if (v === -1) return -1;
      if (idHashKeys[slot] === norm) return v;
      slot = (slot + 1) & idHashMask;
    }
  };
  const lookupAny = (id) => {
    if (typeof id === 'number') {
      if (!Number.isFinite(id)) return -1;
      return lookupNum(id === 0 ? 0 : id);
    }
    return strIdToIdx ? (strIdToIdx.get(id) ?? -1) : -1;
  };

  let nodeCount = 0;
  let processed = 0;
  for (let i = 0; i < nCap; i++) {
    if (canYield && ++processed % 128 === 0) yield;
    const row = rawNodes[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    const id = row[0];
    if (id == null) continue;
    const x = Number(row[1]), y = Number(row[2]), z = Number(row[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (typeof id === 'number') {
      if (!Number.isFinite(id)) {
        if (strIdToIdx?.has(id)) continue;
        if (!strIdToIdx) { strIdToIdx = new Map(); nodeStrIds = new Map(); }
        strIdToIdx.set(id, nodeCount);
        nodeStrIds.set(nodeCount, id);
        nodeNumIds[nodeCount] = NaN;
      } else {
        const norm = id === 0 ? 0 : id;
        let slot = hashNumId(norm, idHashMask);
        let dup = false;
        while (true) {
          const v = idHashVals[slot];
          if (v === -1) break;
          if (idHashKeys[slot] === norm) { dup = true; break; }
          slot = (slot + 1) & idHashMask;
        }
        if (dup) continue;
        idHashKeys[slot] = norm;
        idHashVals[slot] = nodeCount;
        nodeNumIds[nodeCount] = norm;
      }
    } else {
      if (strIdToIdx?.has(id)) continue;
      if (!strIdToIdx) { strIdToIdx = new Map(); nodeStrIds = new Map(); }
      strIdToIdx.set(id, nodeCount);
      nodeStrIds.set(nodeCount, id);
      nodeNumIds[nodeCount] = NaN;
    }
    nodeX[nodeCount] = x;
    nodeY[nodeCount] = y;
    nodeZ[nodeCount] = z;
    if (row.length > 4 && row[4] && typeof row[4] === 'object') {
      const m = row[4];
      for (const _k in m) {
        if (!nodeMeta) nodeMeta = new Map();
        nodeMeta.set(nodeCount, { ...m });
        break;
      }
    }
    nodeCount++;
  }

  const eCap = rawEdges.length;
  const edgeFromRaw = new Int32Array(eCap);
  const edgeToRaw = new Int32Array(eCap);
  const edgeDistRaw = new Float64Array(eCap);
  const edgeFlagsRaw = new Uint8Array(eCap);
  const degree = new Int32Array(nodeCount);
  let edgeMeta = null;
  let edgeCount = 0;
  let totalAdj = 0;
  let hasOneWay = false;
  let isEuclideanAdmissible = true;

  for (let i = 0; i < eCap; i++) {
    if (canYield && ++processed % 128 === 0) yield;
    const row = rawEdges[i];
    if (!Array.isArray(row) || row.length < 2) continue;
    const fromIdx = lookupAny(row[0]);
    const toIdx = lookupAny(row[1]);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) continue;
    const euclid = Math.hypot(nodeX[toIdx] - nodeX[fromIdx], nodeZ[toIdx] - nodeZ[fromIdx]);
    const rawDistance = row[2];
    const weight = rawDistance == null ? euclid : Number(rawDistance);
    if (!Number.isFinite(weight) || weight < 0) continue;
    if (weight < euclid - 1e-9) isEuclideanAdmissible = false;
    const direction = row[3];
    const reverse = direction !== true && direction !== 'forward';
    if (!reverse) hasOneWay = true;
    edgeFromRaw[edgeCount] = fromIdx;
    edgeToRaw[edgeCount] = toIdx;
    edgeDistRaw[edgeCount] = weight;
    edgeFlagsRaw[edgeCount] = reverse ? 3 : 1;
    degree[fromIdx]++;
    totalAdj++;
    if (reverse) {
      degree[toIdx]++;
      totalAdj++;
    }
    if (row.length > 4 && row[4] && typeof row[4] === 'object') {
      const m = row[4];
      for (const _k in m) {
        if (!edgeMeta) edgeMeta = new Map();
        edgeMeta.set(edgeCount, { ...m });
        break;
      }
    }
    edgeCount++;
  }

  // Trim to exact length so every buffer owns exact bytes (clean Transferable layout).
  const finalNodeNumIds = nodeCount === nCap ? nodeNumIds : nodeNumIds.slice(0, nodeCount);
  const finalNodeX = nodeCount === nCap ? nodeX : nodeX.slice(0, nodeCount);
  const finalNodeY = nodeCount === nCap ? nodeY : nodeY.slice(0, nodeCount);
  const finalNodeZ = nodeCount === nCap ? nodeZ : nodeZ.slice(0, nodeCount);
  const edgeFrom = edgeCount === eCap ? edgeFromRaw : edgeFromRaw.slice(0, edgeCount);
  const edgeTo = edgeCount === eCap ? edgeToRaw : edgeToRaw.slice(0, edgeCount);
  const edgeDist = edgeCount === eCap ? edgeDistRaw : edgeDistRaw.slice(0, edgeCount);
  const edgeFlags = edgeCount === eCap ? edgeFlagsRaw : edgeFlagsRaw.slice(0, edgeCount);

  if (canYield && edgeCount > 4096) yield;
  const adjHead = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) adjHead[i + 1] = adjHead[i] + degree[i];
  const adjTo = new Int32Array(totalAdj);
  const adjEdge = new Int32Array(totalAdj);
  const cursor = adjHead.slice(0, nodeCount);
  for (let e = 0; e < edgeCount; e++) {
    if (canYield && (e & 8191) === 8191) yield;
    const u = edgeFrom[e], v = edgeTo[e];
    const p1 = cursor[u]++;
    adjTo[p1] = v;
    adjEdge[p1] = (e << 1) | 1;
    if (edgeFlags[e] & 2) {
      const p2 = cursor[v]++;
      adjTo[p2] = u;
      adjEdge[p2] = e << 1;
    }
  }

  if (canYield && edgeCount > 4096) yield;
  const { compId, compSize } = computeConnectedComponents(nodeCount, edgeCount, edgeFrom, edgeTo);
  if (canYield && edgeCount > 4096) yield;
  const grid = yield* buildSpatialGridWork(edgeCount, edgeFrom, edgeTo, (u) => finalNodeX[u], (u) => finalNodeZ[u], canYield);

  return createCsrGraphObject({
    nodeCount,
    edgeCount,
    snapRadius: Number.isFinite(graphData?.snapRadius) ? Math.max(0, graphData.snapRadius) : 150,
    hasOneWay,
    isEuclideanAdmissible,
    nodeNumIds: finalNodeNumIds,
    nodeStrIds,
    idHashKeys,
    idHashVals,
    idHashMask,
    strIdToIdx,
    nodeX: finalNodeX,
    nodeY: finalNodeY,
    nodeZ: finalNodeZ,
    nodeMeta,
    edgeFrom,
    edgeTo,
    edgeDist,
    edgeFlags,
    edgeMeta,
    adjHead,
    adjTo,
    adjEdge,
    compId,
    compSize,
    ...grid,
  });
}

// Synchronous data loading and cooperative overlays share identical graph rules.
export function buildGraph(graphData) {
  const work = graphConstruction(graphData, false);
  let step;
  do { step = work.next(); } while (!step.done);
  return step.value;
}
export async function buildGraphAsync(graphData, { checkpoint } = {}) {
  const work = graphConstruction(graphData, Boolean(checkpoint));
  let step;
  do { if (checkpoint) await checkpoint(); step = work.next(); } while (!step.done);
  return step.value;
}

/**
 * Create a lightweight local-delta overlay graph referencing an immutable base CSR graph.
 * Avoids cloning base nodes, edges, adjacency, spatial grid, and connected components.
 */
export function createOverlayGraph(baseGraph, {
  heightOverrides = null,
  baseEdgeMetaOverrides = null,
  replacedBaseEdges = null,
  localNodes = [],
  localEdges = [],
  baseDefaultNodeNetwork = 'road',
  hasWalkingBands = false,
  snapRadius = baseGraph.snapRadius,
} = {}) {
  const base = baseGraph;
  const baseN = base.nodeCount;
  const baseE = base.edgeCount;

  const localN = localNodes.length;
  const nodeCount = baseN + localN;
  const localNodeIds = new Array(localN);
  const localNodeX = new Float64Array(localN);
  const localNodeY = new Float64Array(localN);
  const localNodeZ = new Float64Array(localN);
  const localNodeMeta = new Array(localN);
  const localIdToIdx = localN > 0 ? new Map() : null;

  for (let i = 0; i < localN; i++) {
    const row = localNodes[i];
    const id = row[0];
    localNodeIds[i] = id;
    localNodeX[i] = Number(row[1]);
    localNodeY[i] = Number(row[2]);
    localNodeZ[i] = Number(row[3]);
    localNodeMeta[i] = row[4] ? { ...row[4] } : null;
    localIdToIdx.set(id, baseN + i);
  }

  const lookupIdx = (id) => {
    if (localIdToIdx) {
      const li = localIdToIdx.get(id);
      if (li !== undefined) return li;
    }
    return base._lookupNodeIdx(id);
  };
  const getX = (idx) => (idx < baseN ? base.nodeX[idx] : localNodeX[idx - baseN]);
  const getY = (idx) => {
    if (idx < baseN) {
      if (heightOverrides) {
        const oy = heightOverrides.get(idx);
        if (oy !== undefined) return oy;
      }
      return base.nodeY[idx];
    }
    return localNodeY[idx - baseN];
  };
  const getZ = (idx) => (idx < baseN ? base.nodeZ[idx] : localNodeZ[idx - baseN]);

  const rawLocalE = localEdges.length;
  const localEdgeFromRaw = new Int32Array(rawLocalE);
  const localEdgeToRaw = new Int32Array(rawLocalE);
  const localEdgeDistRaw = new Float64Array(rawLocalE);
  const localEdgeFlagsRaw = new Uint8Array(rawLocalE);
  const localEdgePublicIdRaw = new Int32Array(rawLocalE);
  const localEdgeMeta = [];
  let replacedSlotToLocal = null;
  const appendedToLocalList = [];
  let localE = 0;
  let localHasOneWay = false;
  let localIsAdmissible = true;
  let nextPublicId = baseE;

  for (let i = 0; i < rawLocalE; i++) {
    const item = localEdges[i];
    const fromIdx = lookupIdx(item.fromId);
    const toIdx = lookupIdx(item.toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) continue;
    const euclid = Math.hypot(getX(toIdx) - getX(fromIdx), getZ(toIdx) - getZ(fromIdx));
    const weight = item.distance == null ? euclid : Number(item.distance);
    if (!Number.isFinite(weight) || weight < 0) continue;
    if (weight < euclid - 1e-9) localIsAdmissible = false;
    const reverse = item.direction !== true && item.direction !== 'forward';
    if (!reverse) localHasOneWay = true;
    const leIdx = localE++;
    localEdgeFromRaw[leIdx] = fromIdx;
    localEdgeToRaw[leIdx] = toIdx;
    localEdgeDistRaw[leIdx] = weight;
    localEdgeFlagsRaw[leIdx] = reverse ? 3 : 1;
    localEdgeMeta.push(item.meta ? { ...item.meta } : null);
    if (item.reuseBaseSlot != null && replacedBaseEdges?.has(item.reuseBaseSlot) && (!replacedSlotToLocal || !replacedSlotToLocal.has(item.reuseBaseSlot))) {
      if (!replacedSlotToLocal) replacedSlotToLocal = new Map();
      replacedSlotToLocal.set(item.reuseBaseSlot, leIdx);
      localEdgePublicIdRaw[leIdx] = item.reuseBaseSlot;
    } else {
      const pubId = nextPublicId++;
      localEdgePublicIdRaw[leIdx] = pubId;
      appendedToLocalList.push(leIdx);
    }
  }

  const localEdgeFrom = localE === rawLocalE ? localEdgeFromRaw : localEdgeFromRaw.slice(0, localE);
  const localEdgeTo = localE === rawLocalE ? localEdgeToRaw : localEdgeToRaw.slice(0, localE);
  const localEdgeDist = localE === rawLocalE ? localEdgeDistRaw : localEdgeDistRaw.slice(0, localE);
  const localEdgeFlags = localE === rawLocalE ? localEdgeFlagsRaw : localEdgeFlagsRaw.slice(0, localE);
  const localEdgePublicId = localE === rawLocalE ? localEdgePublicIdRaw : localEdgePublicIdRaw.slice(0, localE);
  const appendedToLocal = Int32Array.from(appendedToLocalList);
  const edgeCount = baseE + appendedToLocal.length;

  // Build compact local adjacency map only for nodes touched by local edges.
  let localAdjMap = null;
  if (localE > 0) {
    localAdjMap = new Map();
    const pushAdj = (u, to, leIdx, pubId, forward, dist) => {
      let arr = localAdjMap.get(u);
      if (!arr) localAdjMap.set(u, arr = []);
      arr.push({ to, leIdx, pubId, forward, dist });
    };
    for (let le = 0; le < localE; le++) {
      const u = localEdgeFrom[le], v = localEdgeTo[le], pubId = localEdgePublicId[le], dist = localEdgeDist[le];
      pushAdj(u, v, le, pubId, true, dist);
      if (localEdgeFlags[le] & 2) pushAdj(v, u, le, pubId, false, dist);
    }
  }

  const localGrid = localE > 0
    ? buildSpatialGrid(localE, localEdgeFrom, localEdgeTo, getX, getZ)
    : null;

  // Two-level connected components: only union over local overlay edges + touched base components!
  const baseCompCount = base.compSize.length;
  let compRemap = null;
  let superCompSize = null;
  const localCompId = new Int32Array(localN);
  for (let i = 0; i < localN; i++) localCompId[i] = baseCompCount + i;

  if (localE > 0) {
    const ufParent = new Map();
    const ufFind = (k) => {
      let r = k;
      while (ufParent.has(r) && ufParent.get(r) !== r) r = ufParent.get(r);
      let c = k;
      while (c !== r) {
        const nxt = ufParent.get(c);
        ufParent.set(c, r);
        c = nxt;
      }
      return r;
    };
    const ufUnion = (a, b) => {
      const ra = ufFind(a), rb = ufFind(b);
      if (ra !== rb) ufParent.set(ra, rb);
    };
    const touchedBaseComps = new Set();
    const nodeKey = (u) => {
      if (u < baseN) {
        const bc = base.compId[u];
        touchedBaseComps.add(bc);
        return bc;
      }
      return baseCompCount + (u - baseN);
    };
    for (let le = 0; le < localE; le++) {
      ufUnion(nodeKey(localEdgeFrom[le]), nodeKey(localEdgeTo[le]));
    }
    const sizes = new Map();
    for (const bc of touchedBaseComps) {
      const r = ufFind(bc);
      if (r !== bc) {
        if (!compRemap) compRemap = new Map();
        compRemap.set(bc, r);
      }
      sizes.set(r, (sizes.get(r) ?? 0) + base.compSize[bc]);
    }
    for (let i = 0; i < localN; i++) {
      const k = baseCompCount + i;
      const r = ufFind(k);
      localCompId[i] = r;
      sizes.set(r, (sizes.get(r) ?? 0) + 1);
    }
    superCompSize = sizes;
  }

  const graph = {
    _isCsr: true,
    _isOverlay: true,
    base,
    baseN,
    baseE,
    localN,
    localE,
    nodeCount,
    edgeCount,
    snapRadius: Number.isFinite(snapRadius) ? Math.max(0, snapRadius) : 150,
    hasOneWay: base.hasOneWay || localHasOneWay,
    isEuclideanAdmissible: base.isEuclideanAdmissible && localIsAdmissible,
    hasWalkingBands: Boolean(hasWalkingBands),
    heightOverrides: heightOverrides && heightOverrides.size > 0 ? heightOverrides : null,
    baseEdgeMetaOverrides: baseEdgeMetaOverrides && baseEdgeMetaOverrides.size > 0 ? baseEdgeMetaOverrides : null,
    replacedBaseEdges: replacedBaseEdges && replacedBaseEdges.size > 0 ? replacedBaseEdges : null,
    replacedSlotToLocal,
    baseDefaultNodeNetwork,
    localNodeIds,
    localIdToIdx,
    localNodeX,
    localNodeY,
    localNodeZ,
    localNodeMeta,
    localEdgeFrom,
    localEdgeTo,
    localEdgeDist,
    localEdgeFlags,
    localEdgePublicId,
    localEdgeMeta,
    appendedToLocal,
    localAdjMap,
    localGrid,
    compRemap,
    localCompId,
    superCompSize,
  };

  graph._acquireScratch = function (nCount, bEdgeCount, lEdgeCount) {
    return this.base._acquireScratch(nCount, bEdgeCount, lEdgeCount);
  };
  graph._releaseScratch = function (scratch) {
    this.base._releaseScratch(scratch);
  };
  graph._lookupNodeIdx = lookupIdx;
  graph._getNodeId = function (idx) {
    return idx < this.baseN ? this.base._getNodeId(idx) : this.localNodeIds[idx - this.baseN];
  };
  graph._getNodeX = getX;
  graph._getNodeY = getY;
  graph._getNodeZ = getZ;
  graph._getNodeObj = function (idx) {
    if (idx < this.baseN) {
      const id = this.base._getNodeId(idx);
      const y = getY(idx);
      return this.baseDefaultNodeNetwork
        ? { network: this.baseDefaultNodeNetwork, id, x: this.base.nodeX[idx], y, z: this.base.nodeZ[idx] }
        : { id, x: this.base.nodeX[idx], y, z: this.base.nodeZ[idx] };
    }
    const li = idx - this.baseN;
    const id = this.localNodeIds[li];
    const meta = this.localNodeMeta[li];
    if (meta) return { ...meta, id, x: this.localNodeX[li], y: this.localNodeY[li], z: this.localNodeZ[li] };
    return { id, x: this.localNodeX[li], y: this.localNodeY[li], z: this.localNodeZ[li] };
  };

  graph._localEdgeIndexForPublicId = function (edgeId) {
    if (edgeId >= this.baseE) return this.appendedToLocal[edgeId - this.baseE];
    if (this.replacedSlotToLocal) {
      const le = this.replacedSlotToLocal.get(edgeId);
      if (le !== undefined) return le;
    }
    return -1;
  };

  graph._materializeEdgeObj = function (edgeId) {
    const le = this._localEdgeIndexForPublicId(edgeId);
    if (le >= 0) {
      const u = this.localEdgeFrom[le], v = this.localEdgeTo[le];
      const from = this._getNodeObj(u), to = this._getNodeObj(v);
      const rev = (this.localEdgeFlags[le] & 2) !== 0;
      const meta = this.localEdgeMeta[le];
      if (meta) {
        return { ...meta, id: edgeId, from, to, fromId: from.id, toId: to.id, distance: this.localEdgeDist[le], forward: true, reverse: rev };
      }
      return { id: edgeId, from, to, fromId: from.id, toId: to.id, distance: this.localEdgeDist[le], forward: true, reverse: rev };
    }
    const u = this.base.edgeFrom[edgeId], v = this.base.edgeTo[edgeId];
    const from = this._getNodeObj(u), to = this._getNodeObj(v);
    const rev = (this.base.edgeFlags[edgeId] & 2) !== 0;
    const override = this.baseEdgeMetaOverrides?.get(edgeId);
    if (override) {
      return { ...override, id: edgeId, from, to, fromId: from.id, toId: to.id, distance: this.base.edgeDist[edgeId], forward: true, reverse: rev };
    }
    const baseMeta = this.base.edgeMeta?.get(edgeId);
    if (baseMeta?.sourceBinding) {
      return {
        network: 'road', sourceEdge: edgeId,
        sourceBinding: baseMeta.sourceBinding, physicalValidation: baseMeta.physicalValidation,
        id: edgeId, from, to, fromId: from.id, toId: to.id, distance: this.base.edgeDist[edgeId], forward: true, reverse: rev,
      };
    }
    return {
      network: 'road', sourceEdge: edgeId,
      id: edgeId, from, to, fromId: from.id, toId: to.id, distance: this.base.edgeDist[edgeId], forward: true, reverse: rev,
    };
  };

  graph._getEdgeObj = function (edgeId) {
    const cached = this._getCachedEdgeObj(edgeId);
    if (cached) return cached;
    return this._materializeEdgeObj(edgeId);
  };

  graph._getAdjList = function (idx) {
    const out = [];
    if (idx < this.baseN) {
      const start = this.base.adjHead[idx], end = this.base.adjHead[idx + 1];
      const rep = this.replacedBaseEdges;
      for (let k = start; k < end; k++) {
        const packed = this.base.adjEdge[k];
        const e = packed >>> 1;
        if (rep && rep.has(e)) continue;
        const forward = (packed & 1) !== 0;
        const toIdx = this.base.adjTo[k];
        out.push({ id: this.base._getNodeId(toIdx), distance: this.base.edgeDist[e], edgeId: e, forward });
      }
    }
    const loc = this.localAdjMap?.get(idx);
    if (loc) {
      for (let i = 0; i < loc.length; i++) {
        const item = loc[i];
        out.push({ id: this._getNodeId(item.to), distance: item.dist, edgeId: item.pubId, forward: item.forward });
      }
    }
    return out;
  };

  graph._getCompId = function (idx) {
    if (idx < this.baseN) {
      const bc = this.base.compId[idx];
      return this.compRemap ? (this.compRemap.get(bc) ?? bc) : bc;
    }
    return this.localCompId[idx - this.baseN];
  };

  graph._getCompSize = function (cid) {
    if (this.superCompSize) {
      const s = this.superCompSize.get(cid);
      if (s !== undefined) return s;
    }
    return cid < this.base.compSize.length ? this.base.compSize[cid] : 1;
  };

  attachGraphCompatViews(graph);
  return graph;
}

/** Serialize a base CSR graph into a Transferable payload for zero-copy Worker handoff. */
export function serializeGraphCSR(graph, { transfer = true } = {}) {
  if (!graph?._isCsr || graph._isOverlay) {
    throw new TypeError('serializeGraphCSR requires a base CSR graph');
  }
  const prep = (arr) => {
    if (!transfer) return arr.slice();
    if (arr.byteOffset !== 0 || arr.byteLength !== arr.buffer.byteLength) return arr.slice();
    return arr;
  };
  const nodeNumIds = prep(graph.nodeNumIds);
  const nodeX = prep(graph.nodeX);
  const nodeY = prep(graph.nodeY);
  const nodeZ = prep(graph.nodeZ);
  const idHashKeys = prep(graph.idHashKeys);
  const idHashVals = prep(graph.idHashVals);
  const edgeFrom = prep(graph.edgeFrom);
  const edgeTo = prep(graph.edgeTo);
  const edgeDist = prep(graph.edgeDist);
  const edgeFlags = prep(graph.edgeFlags);
  const adjHead = prep(graph.adjHead);
  const adjTo = prep(graph.adjTo);
  const adjEdge = prep(graph.adjEdge);
  const compId = prep(graph.compId);
  const compSize = prep(graph.compSize);
  const gridEdges = prep(graph.gridEdges);

  const buffers = new Set([
    nodeNumIds.buffer, nodeX.buffer, nodeY.buffer, nodeZ.buffer,
    idHashKeys.buffer, idHashVals.buffer,
    edgeFrom.buffer, edgeTo.buffer, edgeDist.buffer, edgeFlags.buffer,
    adjHead.buffer, adjTo.buffer, adjEdge.buffer,
    compId.buffer, compSize.buffer, gridEdges.buffer,
  ]);

  const gridPayload = graph.gridMode === 'dense'
    ? (() => {
        const gridHead = prep(graph.gridHead);
        buffers.add(gridHead.buffer);
        return {
          gridMode: 'dense',
          minCX: graph.minCX, minCZ: graph.minCZ, gridW: graph.gridW, gridH: graph.gridH,
          gridHead, gridEdges, gridNonEmptyCells: graph.gridNonEmptyCells,
        };
      })()
    : (() => {
        const gridCellKeys = prep(graph.gridCellKeys);
        const gridCellHead = prep(graph.gridCellHead);
        const gridCellLen = prep(graph.gridCellLen);
        buffers.add(gridCellKeys.buffer);
        buffers.add(gridCellHead.buffer);
        buffers.add(gridCellLen.buffer);
        return {
          gridMode: 'sparse',
          gridCellKeys, gridCellHead, gridCellLen,
          gridCellMask: graph.gridCellMask, gridEdges, gridNonEmptyCells: graph.gridNonEmptyCells,
        };
      })();

  const csr = {
    version: 1,
    nodeCount: graph.nodeCount,
    edgeCount: graph.edgeCount,
    snapRadius: graph.snapRadius,
    hasOneWay: graph.hasOneWay,
    isEuclideanAdmissible: graph.isEuclideanAdmissible,
    nodeNumIds, nodeX, nodeY, nodeZ,
    idHashKeys, idHashVals, idHashMask: graph.idHashMask,
    nodeStrEntries: graph.nodeStrIds ? [...graph.nodeStrIds.entries()] : null,
    nodeMetaEntries: graph.nodeMeta ? [...graph.nodeMeta.entries()] : null,
    edgeFrom, edgeTo, edgeDist, edgeFlags,
    edgeMetaEntries: graph.edgeMeta ? [...graph.edgeMeta.entries()] : null,
    adjHead, adjTo, adjEdge,
    compId, compSize,
    ...gridPayload,
  };
  return { csr, transferList: [...buffers] };
}

/** Reconstruct a live CSR graph in O(1) time from a transferred CSR payload. */
export function deserializeGraphCSR(csr) {
  if (!csr || csr.version !== 1) throw new TypeError('Invalid CSR graph payload');
  let nodeStrIds = null;
  let strIdToIdx = null;
  if (Array.isArray(csr.nodeStrEntries) && csr.nodeStrEntries.length > 0) {
    nodeStrIds = new Map(csr.nodeStrEntries);
    strIdToIdx = new Map();
    for (const [idx, id] of csr.nodeStrEntries) strIdToIdx.set(id, idx);
  }
  const nodeMeta = Array.isArray(csr.nodeMetaEntries) && csr.nodeMetaEntries.length > 0
    ? new Map(csr.nodeMetaEntries) : null;
  const edgeMeta = Array.isArray(csr.edgeMetaEntries) && csr.edgeMetaEntries.length > 0
    ? new Map(csr.edgeMetaEntries) : null;

  return createCsrGraphObject({
    nodeCount: csr.nodeCount,
    edgeCount: csr.edgeCount,
    snapRadius: csr.snapRadius,
    hasOneWay: csr.hasOneWay,
    isEuclideanAdmissible: csr.isEuclideanAdmissible,
    nodeNumIds: csr.nodeNumIds,
    nodeStrIds,
    idHashKeys: csr.idHashKeys,
    idHashVals: csr.idHashVals,
    idHashMask: csr.idHashMask,
    strIdToIdx,
    nodeX: csr.nodeX,
    nodeY: csr.nodeY,
    nodeZ: csr.nodeZ,
    nodeMeta,
    edgeFrom: csr.edgeFrom,
    edgeTo: csr.edgeTo,
    edgeDist: csr.edgeDist,
    edgeFlags: csr.edgeFlags,
    edgeMeta,
    adjHead: csr.adjHead,
    adjTo: csr.adjTo,
    adjEdge: csr.adjEdge,
    compId: csr.compId,
    compSize: csr.compSize,
    gridMode: csr.gridMode,
    minCX: csr.minCX,
    minCZ: csr.minCZ,
    gridW: csr.gridW,
    gridH: csr.gridH,
    gridHead: csr.gridHead,
    gridCellKeys: csr.gridCellKeys,
    gridCellHead: csr.gridCellHead,
    gridCellLen: csr.gridCellLen,
    gridCellMask: csr.gridCellMask,
    gridEdges: csr.gridEdges,
    gridNonEmptyCells: csr.gridNonEmptyCells,
  });
}

// --- Spatial grid query primitives ---

function scanGridForEdges(grid, ix, iz, range, stampArr, stamp, skipSet, onEdge) {
  if (!grid || grid.gridNonEmptyCells === 0) return;
  const gridEdges = grid.gridEdges;
  if (grid.gridMode === 'dense') {
    const { minCX, minCZ, gridW, gridH, gridHead } = grid;
    const x0 = Math.max(0, ix - range - minCX);
    const x1 = Math.min(gridW - 1, ix + range - minCX);
    const z0 = Math.max(0, iz - range - minCZ);
    const z1 = Math.min(gridH - 1, iz + range - minCZ);
    if (x0 > x1 || z0 > z1) return;
    for (let cz = z0; cz <= z1; cz++) {
      const row = cz * gridW;
      for (let cx = x0; cx <= x1; cx++) {
        const cell = row + cx;
        for (let k = gridHead[cell], end = gridHead[cell + 1]; k < end; k++) {
          const e = gridEdges[k];
          if (stampArr[e] === stamp) continue;
          stampArr[e] = stamp;
          if (skipSet && skipSet.has(e)) continue;
          onEdge(e);
        }
      }
    }
    return;
  }
  const { gridCellKeys, gridCellHead, gridCellLen, gridCellMask } = grid;
  for (let gx = ix - range; gx <= ix + range; gx++) {
    for (let gz = iz - range; gz <= iz + range; gz++) {
      const ck = encodeCellPair(gx, gz);
      let slot = hashCellPair(gx, gz, gridCellMask);
      while (true) {
        const head = gridCellHead[slot];
        if (head === -1) break;
        if (gridCellKeys[slot] === ck) {
          const end = head + gridCellLen[slot];
          for (let k = head; k < end; k++) {
            const e = gridEdges[k];
            if (stampArr[e] === stamp) continue;
            stampArr[e] = stamp;
            if (skipSet && skipSet.has(e)) continue;
            onEdge(e);
          }
          break;
        }
        slot = (slot + 1) & gridCellMask;
      }
    }
  }
}

function projectToEdge(position, edge) {
  const useY = finiteY(position);
  const px = Number(position.x), pz = Number(position.z);
  const py = useY ? Number(position.y) : 0;
  const ax = edge.from.x, az = edge.from.z;
  const ay = useY ? edge.from.y : 0;
  const dx = edge.to.x - ax, dz = edge.to.z - az;
  const dy = useY ? edge.to.y - ay : 0;
  const denominator = dx * dx + dy * dy + dz * dz;
  const t = denominator > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / denominator)) : 0;
  const point = {
    x: ax + dx * t,
    y: edge.from.y + (edge.to.y - edge.from.y) * t,
    z: az + dz * t,
    ...(edge.network ? { network: edge.network } : {}),
    ...(edge.network === 'local' ? { spaceId: edge.from.spaceId, level: edge.from.level === edge.to.level ? edge.from.level : undefined } : {}),
  };
  const horizontal = horizontalDistance(position, point);
  const vertical = useY ? Math.abs(py - point.y) : 0;
  return { edge, t, point, horizontalDistance: horizontal, verticalDistance: vertical, distance: Math.hypot(horizontal, vertical) };
}

function projectCsrEdgeFast(graph, publicEdgeId, u, v, position, useY, px, py, pz) {
  const ax = graph._getNodeX(u), az = graph._getNodeZ(u);
  const ayRaw = graph._getNodeY(u), byRaw = graph._getNodeY(v);
  const ay = useY ? ayRaw : 0;
  const dx = graph._getNodeX(v) - ax, dz = graph._getNodeZ(v) - az;
  const dy = useY ? byRaw - ay : 0;
  const denominator = dx * dx + dy * dy + dz * dz;
  const t = denominator > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / denominator)) : 0;
  const qx = ax + dx * t;
  const qy = ayRaw + (byRaw - ayRaw) * t;
  const qz = az + dz * t;
  const horizontal = Math.hypot(px - qx, pz - qz);
  const vertical = useY ? Math.abs(py - qy) : 0;
  return { t, qx, qy, qz, horizontal, vertical, distance: Math.hypot(horizontal, vertical), u, v, publicEdgeId };
}

function queryNearbyProjectionsCsr(graph, position, radius, { horizontal = false, trackNearest = false, maxKeepHorizontal = radius, maxKeepVertical = Infinity, lazyEdge = false, scratch = null } = {}) {
  const pos = horizontal ? { x: position.x, z: position.z } : position;
  const useY = finiteY(pos);
  const px = Number(pos.x), pz = Number(pos.z);
  const py = useY ? Number(pos.y) : 0;
  const ix = Math.floor(px / CELL_SIZE), iz = Math.floor(pz / CELL_SIZE);
  const range = Math.ceil((radius + EDGE_SAMPLE_STEP) / CELL_SIZE);

  const ownedScratch = !scratch;
  const sc = scratch ?? graph._acquireScratch(graph.nodeCount, graph._isOverlay ? graph.baseE : graph.edgeCount, graph._isOverlay ? graph.localE : 0);
  const found = [];
  let totalWithinRadius = 0;
  let firstInRadius = null;
  let bestNearest = null;
  let bestNearestEdgeId = -1;
  let bestNearestDist = Infinity;

  const materializeCandidate = (p) => {
    const edge = graph._getEdgeObj(p.publicEdgeId);
    const point = {
      x: p.qx, y: p.qy, z: p.qz,
      ...(edge.network ? { network: edge.network } : {}),
      ...(edge.network === 'local' ? { spaceId: edge.from.spaceId, level: edge.from.level === edge.to.level ? edge.from.level : undefined } : {}),
    };
    return {
      edge, t: p.t, point,
      horizontalDistance: p.horizontal, verticalDistance: p.vertical, distance: p.distance,
      _u: p.u, _v: p.v, _edgeId: p.publicEdgeId,
    };
  };

  const evalEdge = (publicEdgeId, u, v) => {
    const p = projectCsrEdgeFast(graph, publicEdgeId, u, v, pos, useY, px, py, pz);
    if (trackNearest && (p.distance < bestNearestDist || (p.distance === bestNearestDist && publicEdgeId < bestNearestEdgeId))) {
      bestNearestDist = p.distance;
      bestNearestEdgeId = publicEdgeId;
      bestNearest = p;
    }
    if (p.horizontal <= radius) {
      totalWithinRadius++;
      if (!firstInRadius
        || p.horizontal < firstInRadius.horizontal
        || (p.horizontal === firstInRadius.horizontal && (p.vertical < firstInRadius.vertical || (p.vertical === firstInRadius.vertical && publicEdgeId < firstInRadius.publicEdgeId)))) {
        firstInRadius = p;
      }
      if (p.horizontal <= maxKeepHorizontal && p.vertical <= maxKeepVertical) {
        if (lazyEdge) {
          found.push({
            _raw: p,
            _edgeId: publicEdgeId,
            _u: u,
            _v: v,
            t: p.t,
            horizontalDistance: p.horizontal,
            verticalDistance: p.vertical,
            distance: p.distance,
            point: null,
            edge: null,
          });
        } else {
          found.push(materializeCandidate(p));
        }
      }
    }
  };

  try {
    if (graph._isOverlay) {
      const base = graph.base;
      if (base.edgeCount > 0) {
        const st = nextEdgeStamp(sc);
        scanGridForEdges(base, ix, iz, range, sc.edgeStamp, st, graph.replacedBaseEdges, (e) => {
          evalEdge(e, base.edgeFrom[e], base.edgeTo[e]);
        });
      }
      if (graph.localE > 0 && graph.localGrid) {
        const lst = nextLocalEdgeStamp(sc);
        scanGridForEdges(graph.localGrid, ix, iz, range, sc.localEdgeStamp, lst, null, (le) => {
          evalEdge(graph.localEdgePublicId[le], graph.localEdgeFrom[le], graph.localEdgeTo[le]);
        });
      }
    } else if (graph.edgeCount > 0) {
      const st = nextEdgeStamp(sc);
      scanGridForEdges(graph, ix, iz, range, sc.edgeStamp, st, null, (e) => {
        evalEdge(e, graph.edgeFrom[e], graph.edgeTo[e]);
      });
    }
  } finally {
    if (ownedScratch) graph._releaseScratch(sc);
  }

  found.sort((a, b) => a.horizontalDistance - b.horizontalDistance || a.verticalDistance - b.verticalDistance || a._edgeId - b._edgeId);

  const nearest = trackNearest && bestNearest ? materializeCandidate(bestNearest) : null;
  return {
    found,
    nearest,
    totalWithinRadius,
    firstInRadius: firstInRadius ? () => materializeCandidate(firstInRadius) : () => null,
    materializeCandidate,
  };
}

/** Lightweight horizontal projection query for buildWalkNetwork road-contact candidates (avoids node/edge object churn). */
export function routeProjectionsLite(graph, position, radius = graph?.snapRadius ?? 150) {
  if (!graph?._isCsr) {
    return routeProjections(graph, position, radius, { horizontal: true }).map((c) => ({
      edgeId: c.edge.id,
      fromId: c.edge.fromId,
      t: c.t,
      point: c.point,
      horizontalDistance: c.horizontalDistance,
      verticalDistance: c.verticalDistance,
      distance: c.distance,
      edge: c.edge,
    }));
  }
  const { found } = queryNearbyProjectionsCsr(graph, position, radius, { horizontal: true, lazyEdge: true });
  const out = new Array(found.length);
  for (let i = 0; i < found.length; i++) {
    const item = found[i];
    const p = item._raw;
    const edgeId = item._edgeId;
    const fromId = graph._getNodeId(item._u);
    out[i] = {
      edgeId,
      fromId,
      uIdx: item._u,
      t: p.t,
      point: { x: p.qx, y: p.qy, z: p.qz },
      horizontalDistance: p.horizontal,
      verticalDistance: p.vertical,
      distance: p.distance,
      edge: { id: edgeId, fromId },
    };
  }
  return out;
}

function legacyNearbyEdges(grid, position, radius) {
  const ix = Math.floor(position.x / CELL_SIZE), iz = Math.floor(position.z / CELL_SIZE);
  const range = Math.ceil((radius + EDGE_SAMPLE_STEP) / CELL_SIZE);
  const found = new Set();
  for (let x = ix - range; x <= ix + range; x++) {
    for (let z = iz - range; z <= iz + range; z++) {
      for (const edge of grid.get(cellKey(x, z)) ?? []) found.add(edge);
    }
  }
  return found;
}

export function routeProjections(graph, position, radius = graph?.snapRadius ?? 150, { horizontal = false } = {}) {
  if (!graph) return [];
  if (graph._isCsr) {
    const { found } = queryNearbyProjectionsCsr(graph, position, radius, { horizontal });
    for (let i = 0; i < found.length; i++) {
      delete found[i]._u;
      delete found[i]._v;
      delete found[i]._edgeId;
    }
    return found;
  }
  const grid = graph.edgeGrid;
  if (!grid) return [];
  return [...legacyNearbyEdges(grid, position, radius)]
    .map((edge) => projectToEdge(horizontal ? { x: position.x, z: position.z } : position, edge))
    .filter((candidate) => candidate.horizontalDistance <= radius)
    .sort((a, b) => a.horizontalDistance - b.horizontalDistance || a.verticalDistance - b.verticalDistance || a.edge.id - b.edge.id);
}

const publicPosition = (position) => {
  const result = { x: Number(position.x), z: Number(position.z) };
  if (finiteY(position)) result.y = Number(position.y);
  return result;
};

function dedupePoints(points) {
  const result = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y, point.z - last.z) > 1e-7) result.push(point);
  }
  return result;
}

const edgePoint = (edge, t) => t === 0 ? pointOf(edge.from) : t === 1 ? pointOf(edge.to) : {
  x: edge.from.x + (edge.to.x - edge.from.x) * t,
  y: edge.from.y + (edge.to.y - edge.from.y) * t,
  z: edge.from.z + (edge.to.z - edge.from.z) * t,
  ...(edge.network ? { network: edge.network } : {}),
  ...(edge.network === 'local' ? { spaceId: edge.from.spaceId, level: edge.from.level === edge.to.level ? edge.from.level : undefined } : {}),
};
const routeSegment = (edge, fromT, toT) => ({
  edgeId: edge.id, sourceEdge: edge.sourceEdge, network: edge.network, record: edge.record,
  ...(edge.sourceBinding ? { sourceBinding: edge.sourceBinding, physicalValidation: edge.physicalValidation } : {}),
  fromT, toT, from: edgePoint(edge, fromT), to: edgePoint(edge, toT),
  distance: Math.abs(toT - fromT) * edge.distance,
});

// Internal opt-in for a revision-checked graph with fixed nonnegative costs
// and a fixed per-attempt segment predicate. Never infer purity from a callback.
export const stableWalkPolicy = Symbol('stable walk search');
// Internal opt-in indicating an edgeCost callback is guaranteed >= physical edge distance.
export const admissibleWalkCost = Symbol('admissible walk cost');
const acceptAll = () => true;
const TARGET_SNAP_WEIGHT = 3.0;

/** Fast concentric spatial-grid ring search for nearest reachable point in startComps (undirected, acceptAll). */
function nearestPointInComponentsRing(graph, targetPosition, startComps, maxTargetVertical, initialPoint, initialDist, scratch) {
  let closestPoint = initialPoint;
  let closestDist = initialDist;
  const useTargetY = finiteY(targetPosition);
  const targetY = useTargetY ? Number(targetPosition.y) : 0;
  const tx = Number(targetPosition.x), tz = Number(targetPosition.z);

  const considerPt = (x, y, z, edgeObj, nodeIdx) => {
    if (useTargetY && Math.abs(y - targetY) > maxTargetVertical) return;
    const d = Math.hypot(x - tx, z - tz);
    if (d < closestDist) {
      closestDist = d;
      if (nodeIdx >= 0) {
        closestPoint = pointOf(graph._getNodeObj(nodeIdx));
      } else {
        closestPoint = pointOf(edgeObj);
      }
    }
  };

  const evalEdgeSpan = (publicEdgeId, u, v) => {
    const comp = graph._getCompId(u);
    if (!startComps.has(comp)) return;
    const ax = graph._getNodeX(u), ay = graph._getNodeY(u), az = graph._getNodeZ(u);
    const bx = graph._getNodeX(v), by = graph._getNodeY(v), bz = graph._getNodeZ(v);
    considerPt(ax, ay, az, null, u);
    considerPt(bx, by, bz, null, v);
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const rawT = lenSq > 0 ? ((tx - ax) * dx + (tz - az) * dz) / lenSq : 0;
    const clampedT = Math.max(0, Math.min(1, rawT));
    const qx = ax + dx * clampedT;
    const qy = ay + (by - ay) * clampedT;
    const qz = az + dz * clampedT;
    if (useTargetY && Math.abs(qy - targetY) > maxTargetVertical) return;
    const d = Math.hypot(qx - tx, qz - tz);
    if (d < closestDist) {
      closestDist = d;
      const edgeObj = graph._getEdgeObj(publicEdgeId);
      closestPoint = pointOf(edgePoint(edgeObj, clampedT));
    }
  };

  const base = graph._isOverlay ? graph.base : graph;
  const rep = graph._isOverlay ? graph.replacedBaseEdges : null;

  // Always check local overlay edges directly (typically tiny: 0..2000).
  if (graph._isOverlay && graph.localE > 0) {
    for (let le = 0; le < graph.localE; le++) {
      evalEdgeSpan(graph.localEdgePublicId[le], graph.localEdgeFrom[le], graph.localEdgeTo[le]);
    }
  }

  if (base.edgeCount === 0) return { closestPoint, closestDist };

  if (base.gridMode !== 'dense') {
    for (let e = 0; e < base.edgeCount; e++) {
      if (rep && rep.has(e)) continue;
      evalEdgeSpan(e, base.edgeFrom[e], base.edgeTo[e]);
    }
    return { closestPoint, closestDist };
  }

  const { minCX, minCZ, gridW, gridH, gridHead, gridEdges } = base;
  const tcx = Math.floor(tx / CELL_SIZE) - minCX;
  const tcz = Math.floor(tz / CELL_SIZE) - minCZ;
  const maxRing = Math.max(
    Math.abs(tcx), Math.abs(gridW - 1 - tcx),
    Math.abs(tcz), Math.abs(gridH - 1 - tcz),
  );
  const stamp = nextEdgeStamp(scratch);
  const edgeStamp = scratch.edgeStamp;

  const visitCell = (cx, cz) => {
    if (cx < 0 || cx >= gridW || cz < 0 || cz >= gridH) return;
    const cell = cz * gridW + cx;
    for (let k = gridHead[cell], end = gridHead[cell + 1]; k < end; k++) {
      const e = gridEdges[k];
      if (edgeStamp[e] === stamp) continue;
      edgeStamp[e] = stamp;
      if (rep && rep.has(e)) continue;
      evalEdgeSpan(e, base.edgeFrom[e], base.edgeTo[e]);
    }
  };

  for (let r = 0; r <= maxRing; r++) {
    // Lower bound on distance from targetPosition to any edge sampled strictly outside ring r-1.
    if (r >= 2) {
      const innerMinDist = (r - 1) * CELL_SIZE - EDGE_SAMPLE_STEP;
      if (innerMinDist >= closestDist) break;
    }
    if (r === 0) {
      visitCell(tcx, tcz);
    } else {
      const xMin = tcx - r, xMax = tcx + r;
      const zMin = tcz - r, zMax = tcz + r;
      for (let cx = xMin; cx <= xMax; cx++) {
        visitCell(cx, zMin);
        visitCell(cx, zMax);
      }
      for (let cz = zMin + 1; cz <= zMax - 1; cz++) {
        visitCell(xMin, cz);
        visitCell(xMax, cz);
      }
    }
  }
  return { closestPoint, closestDist };
}

/** A* / Dijkstra between projections that lie on explicit CSR graph edges. */
function* routeSearchCsr(graph, startPosition, targetPosition, {
  maxStartVertical = 0.9,
  maxTargetVertical = 0.9,
  maxStartDistance = 4,
  startAccept,
  targetAccept = acceptAll,
  targetRadius = graph?.snapRadius ?? 150,
  segmentAccept = acceptAll,
  edgeCost = null,
  allStarts = false,
  compareByTotalDistance = false,
  maxTargetSnapDistance = Infinity,
  interactionRadius = Infinity,
  targetEndTrace = null,
  requireClearEnd = false,
  [stableWalkPolicy]: stable = false,
  [admissibleWalkCost]: admissibleCost = false,
} = {}, plainCheckpoint = true, precomputedStart = null, canYield = false) {
  const canSettle = stable === true || (plainCheckpoint && !edgeCost && segmentAccept === acceptAll && !startAccept && targetAccept === acceptAll && !targetEndTrace);
  const hasEdgeCost = typeof edgeCost === 'function';
  const weightOf = hasEdgeCost ? edgeCost : (_edge, dist) => dist;
  const hasCustomSegmentAccept = segmentAccept !== acceptAll;
  const hasCustomStartAccept = typeof startAccept === 'function';
  const hasCustomTargetAccept = targetAccept !== acceptAll;
  const acceptStart = hasCustomStartAccept ? startAccept : () => true;
  const empty = (reason, extra = {}) => ({ points: [], distance: 0, reachable: false, reason, lastReachablePoint: null, ...extra });

  if (!graph || graph.nodeCount === 0 || graph.edgeCount === 0) return empty('no-road-graph');
  const valid = (p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z));
  if (!valid(startPosition) || !valid(targetPosition)) return empty('invalid-position');

  const scratch = graph._acquireScratch(graph.nodeCount, graph._isOverlay ? graph.baseE : graph.edgeCount, graph._isOverlay ? graph.localE : 0);
  try {
    const maxSnap = graph.snapRadius ?? 150;
    const searchRadius = Math.max(maxStartDistance, maxSnap);
    let withinStartDistance, nearest;
    if (precomputedStart) {
      withinStartDistance = precomputedStart.withinStartDistance;
      nearest = precomputedStart.nearest;
    } else {
      const sp = queryNearbyProjectionsCsr(graph, startPosition, searchRadius, {
        trackNearest: true, maxKeepHorizontal: maxStartDistance, scratch,
      });
      withinStartDistance = sp.found;
      nearest = sp.nearest;
    }
    const withinStartLayer = withinStartDistance.filter((c) => c.verticalDistance <= maxStartVertical);
    const acceptedStarts = withinStartLayer.filter((c) => acceptStart(c));

    // Query targets lazily: only materialize edge/node objects when actually needed!
    const tpQuery = queryNearbyProjectionsCsr(graph, targetPosition, targetRadius, {
      maxKeepVertical: maxTargetVertical,
      lazyEdge: !hasCustomTargetAccept && !hasCustomSegmentAccept,
      scratch,
    });
    const ensureTargetMat = (t) => {
      if (t.edge) return t;
      const mat = tpQuery.materializeCandidate(t._raw);
      t.edge = mat.edge;
      t.point = mat.point;
      return t;
    };
    const nearbyTargetCount = tpQuery.totalWithinRadius;
    const withinTargetLayer = tpQuery.found;
    const targets = hasCustomTargetAccept ? withinTargetLayer.filter((c) => targetAccept(c)) : withinTargetLayer;

    const getEdgeFlagsForId = (edgeId) => {
      if (!graph._isOverlay) return graph.edgeFlags[edgeId];
      const le = graph._localEdgeIndexForPublicId(edgeId);
      return le >= 0 ? graph.localEdgeFlags[le] : graph.base.edgeFlags[edgeId];
    };
    const getEdgeDistForId = (edgeId) => {
      if (!graph._isOverlay) return graph.edgeDist[edgeId];
      const le = graph._localEdgeIndexForPublicId(edgeId);
      return le >= 0 ? graph.localEdgeDist[le] : graph.base.edgeDist[edgeId];
    };

    const canDepart = (c) => (c.edge.forward && segmentAccept(c.edge, c.t, 1))
      || (c.edge.reverse && segmentAccept(c.edge, c.t, 0))
      || targets.some((t) => t._edgeId === c.edge.id && ((t.t >= c.t && c.edge.forward) || (t.t <= c.t && c.edge.reverse)) && segmentAccept(c.edge, c.t, t.t));
    const qualifiedStarts = acceptedStarts.filter((c) => canDepart(c)).sort((a, b) => a.distance - b.distance || a.edge.id - b.edge.id);
    const start = qualifiedStarts[0] ?? acceptedStarts[0] ?? withinStartLayer[0] ?? withinStartDistance[0] ?? nearest;
    if (!start) return empty('no-nearby-road-node');

    const endpointMeta = (target, departure = start) => {
      const matTarget = target ? ensureTargetMat(target) : null;
      return {
        startSnapDistance: departure.horizontalDistance,
        startVerticalOffset: departure.verticalDistance,
        targetSnapDistance: matTarget?.horizontalDistance ?? null,
        startPosition: publicPosition(startPosition),
        targetPosition: publicPosition(targetPosition),
        startRoadPosition: pointOf(departure.point),
        targetRoadPosition: matTarget ? pointOf(matTarget.point) : null,
        targetVerticalOffset: matTarget?.verticalDistance ?? null,
        targetSnapNote: matTarget && matTarget.horizontalDistance > 0.25 ? '路线终点落在附近道路投影点，目标位置仍为路外原始位置。' : null,
      };
    };
    if (!withinStartDistance.length) return empty('off-road-start', endpointMeta(targets[0] ?? tpQuery.firstInRadius()));
    if (!withinStartLayer.length || !acceptedStarts.length) return empty('unreachable-start-layer', endpointMeta(targets[0] ?? tpQuery.firstInRadius()));
    if (!nearbyTargetCount) return empty('no-nearby-road-node', { ...endpointMeta(null), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });
    if (!withinTargetLayer.length) return empty('unreachable-target-layer', { ...endpointMeta(tpQuery.firstInRadius()), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });
    if (!targets.length) return empty('target-access-rejected', { ...endpointMeta(withinTargetLayer[0]), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });
    if (!qualifiedStarts.length) return empty('disconnected-road-network', { ...endpointMeta(targets[0]), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });

    const endTraceCache = typeof targetEndTrace === 'function' ? new Map() : null;
    const checkEndTrace = (endPoint) => {
      const k = JSON.stringify([endPoint.x, endPoint.y, endPoint.z]);
      if (!endTraceCache.has(k)) endTraceCache.set(k, targetEndTrace(endPoint, targetPosition));
      return endTraceCache.get(k);
    };
    const effectiveTargetGap = (t) => (Number.isFinite(t?.reachedGap) ? t.reachedGap : t.horizontalDistance);
    const effectiveFinalLeg = (t) => (Number.isFinite(t?.finalLegLength) ? t.finalLegLength : 0);
    const isBetterCandidate = (target, route, curTarget, curRoute) => {
      if (!curRoute) return true;
      const candGap = effectiveTargetGap(target);
      const curGap = effectiveTargetGap(curTarget);
      if (compareByTotalDistance) {
        const candTotal = route.distance + effectiveFinalLeg(target) + TARGET_SNAP_WEIGHT * candGap;
        const curTotal = curRoute.distance + effectiveFinalLeg(curTarget) + TARGET_SNAP_WEIGHT * curGap;
        if (candTotal < curTotal - 1e-7) return true;
        if (candTotal > curTotal + 1e-7) return false;
      }
      const snapDelta = candGap - curGap;
      return snapDelta < -1e-7 || (Math.abs(snapDelta) <= 1e-7 && (
        (route.distance + effectiveFinalLeg(target)) < (curRoute.distance + effectiveFinalLeg(curTarget)) - 1e-7 ||
        (Math.abs((route.distance + effectiveFinalLeg(target)) - (curRoute.distance + effectiveFinalLeg(curTarget))) <= 1e-7 && (
          target.verticalDistance < curTarget.verticalDistance ||
          (target.verticalDistance === curTarget.verticalDistance && target._edgeId < curTarget._edgeId)
        ))
      ));
    };

    const adjacencyPatched = graph._isAdjacencyPatched();
    const nodesPatched = graph._isNodesPatched();
    const isOverlay = graph._isOverlay;
    const base = isOverlay ? graph.base : graph;
    const baseN = isOverlay ? graph.baseN : graph.nodeCount;
    const baseAdjHead = base.adjHead;
    const baseAdjTo = base.adjTo;
    const baseAdjEdge = base.adjEdge;
    const baseEdgeDist = base.edgeDist;
    const baseEdgeFrom = base.edgeFrom;
    const baseEdgeTo = base.edgeTo;
    const baseEdgeFlags = base.edgeFlags;
    const baseNodeX = base.nodeX;
    const baseNodeY = base.nodeY;
    const baseNodeZ = base.nodeZ;
    const heightOverrides = isOverlay ? graph.heightOverrides : null;
    const replacedBaseEdges = isOverlay ? graph.replacedBaseEdges : null;
    const baseEdgeMetaOverrides = isOverlay ? graph.baseEdgeMetaOverrides : null;
    const baseEdgeMeta = base.edgeMeta;
    const localAdjMap = isOverlay ? graph.localAdjMap : null;
    const localNodeX = isOverlay ? graph.localNodeX : null;
    const localNodeY = isOverlay ? graph.localNodeY : null;
    const localNodeZ = isOverlay ? graph.localNodeZ : null;
    const hasExternalViews = graph._hasExternalEdgeViews();

    // Reusable flyweight edge object for zero-GC callbacks on unmodified base edges.
    const flyFrom = { id: 0, x: 0, y: 0, z: 0, ...(isOverlay ? { network: 'road' } : {}) };
    const flyTo = { id: 0, x: 0, y: 0, z: 0, ...(isOverlay ? { network: 'road' } : {}) };
    const flyEdge = {
      id: 0, from: flyFrom, to: flyTo, fromId: 0, toId: 0, distance: 0, forward: true, reverse: true,
      ...(isOverlay ? { network: 'road', sourceEdge: 0 } : {}),
    };

    const getBaseEdgeForCallback = (e) => {
      if (hasExternalViews) {
        const cached = graph._getCachedEdgeObj(e);
        if (cached) return cached;
      }
      if ((baseEdgeMetaOverrides && baseEdgeMetaOverrides.has(e)) || (baseEdgeMeta && baseEdgeMeta.has(e))) {
        return graph._getEdgeObj(e);
      }
      const u = baseEdgeFrom[e], v = baseEdgeTo[e];
      flyFrom.id = base._getNodeId(u);
      flyFrom.x = baseNodeX[u];
      flyFrom.y = heightOverrides ? (heightOverrides.get(u) ?? baseNodeY[u]) : baseNodeY[u];
      flyFrom.z = baseNodeZ[u];
      flyTo.id = base._getNodeId(v);
      flyTo.x = baseNodeX[v];
      flyTo.y = heightOverrides ? (heightOverrides.get(v) ?? baseNodeY[v]) : baseNodeY[v];
      flyTo.z = baseNodeZ[v];
      flyEdge.id = e;
      flyEdge.fromId = flyFrom.id;
      flyEdge.toId = flyTo.id;
      flyEdge.distance = baseEdgeDist[e];
      flyEdge.reverse = (baseEdgeFlags[e] & 2) !== 0;
      if (isOverlay) flyEdge.sourceEdge = e;
      return flyEdge;
    };

    const needEdgeObjInLoop = hasEdgeCost || hasCustomSegmentAccept;
    const tx = Number(targetPosition.x), tz = Number(targetPosition.z);
    const effectiveInteractionLimit = Number.isFinite(interactionRadius) ? Math.max(interactionRadius, 0.25) : Infinity;

    let processed = 0;

    function* searchFromStarts(starts, useApproachCost) {
      const gen = nextGen(scratch);
      const dist = scratch.dist;
      const prevNode = scratch.prevNode;
      const prevEdge = scratch.prevEdge;
      const seenGen = scratch.seenGen;
      let hNode = scratch.heapNode;
      let hF = scratch.heapF;
      let hG = scratch.heapG;
      let hSize = 0;

      const heapPush = (u, g, f) => {
        if (hSize >= hNode.length) {
          const newCap = hNode.length * 2;
          const nn = new Int32Array(newCap); nn.set(hNode); hNode = scratch.heapNode = nn;
          const nf = new Float64Array(newCap); nf.set(hF); hF = scratch.heapF = nf;
          const ng = new Float64Array(newCap); ng.set(hG); hG = scratch.heapG = ng;
        }
        let i = hSize++;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (hF[p] <= f) break;
          hNode[i] = hNode[p]; hF[i] = hF[p]; hG[i] = hG[p];
          i = p;
        }
        hNode[i] = u; hF[i] = f; hG[i] = g;
      };

      const seeds = new Map();
      const startsByEdge = new Map();
      const startComps = new Set();
      let maxStartCompSize = 0;

      for (const departure of starts) {
        let bucket = startsByEdge.get(departure.edge.id);
        if (!bucket) startsByEdge.set(departure.edge.id, bucket = []);
        bucket.push(departure);
        const comp = graph._getCompId(departure._u);
        if (!startComps.has(comp)) {
          startComps.add(comp);
          const sz = graph._getCompSize(comp);
          if (sz > maxStartCompSize) maxStartCompSize = sz;
        }
      }

      const approachCost = (c) => (useApproachCost ? c.distance : 0);

      // Filter targets by undirected connected component (eliminates disconnected stub pending poison!).
      const reachableTargets = [];
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (startComps.has(graph._getCompId(t._u))) reachableTargets.push(t);
      }

      // Fast unreachable short-circuit when no target shares a component with any start.
      if (reachableTargets.length === 0 && !graph.hasOneWay && !hasCustomSegmentAccept && !nodesPatched && !adjacencyPatched && maxStartCompSize > 512) {
        return {
          bestRoute: null, bestTarget: null, bestFallbackRoute: null, bestFallbackTarget: null,
          bestBlockedLeg: null, rejectedEndGapCount: 0, rejectedEndTraceCount: 0,
          visited: null, gen, starts, approachCost, startComps, useRingFallback: true,
        };
      }

      // Determine A* heuristic and target settlement set.
      const canUseAStar = canSettle && graph.isEuclideanAdmissible && (!hasEdgeCost || admissibleCost === true) && !adjacencyPatched && reachableTargets.length > 0;
      let useAStar = false;
      let heuristicKind = 0; // 0: none, 1: single point (hx, hz), 2: multi-point (pts), 3: ball (tx, tz, slack)
      let hx = tx, hz = tz, hSlack = 0;
      let hPtsX = null, hPtsZ = null;
      let goalBounds = null; // Map<nodeIdx, Array<{ extraCost }>> for A* f > bestBound early stop
      let bestBound = Infinity;

      const pending = new Set();
      if (canSettle) {
        const validReachable = reachableTargets.filter((t) =>
          (!Number.isFinite(maxTargetSnapDistance) || t.horizontalDistance <= maxTargetSnapDistance) &&
          (!Number.isFinite(effectiveInteractionLimit) || t.horizontalDistance <= effectiveInteractionLimit),
        );

        if (canUseAStar && !endTraceCache && validReachable.length > 0) {
          if (compareByTotalDistance) {
            useAStar = true;
            heuristicKind = 1; // h(u) = euclid(u, targetPosition) — 0 slack because TARGET_SNAP_WEIGHT = 3.0 >= 1.0!
            hx = tx; hz = tz;
            goalBounds = new Map();
            for (const t of validReachable) {
              const snapTerm = TARGET_SNAP_WEIGHT * t.horizontalDistance;
              const flags = getEdgeFlagsForId(t._edgeId);
              const eDist = getEdgeDistForId(t._edgeId);
              const fwdOk = (flags & 1) !== 0 && (!hasCustomSegmentAccept || segmentAccept(ensureTargetMat(t).edge, 0, t.t));
              const revOk = (flags & 2) !== 0 && (!hasCustomSegmentAccept || segmentAccept(ensureTargetMat(t).edge, 1, t.t));
              if (fwdOk) {
                pending.add(t._u);
                const extra = (hasEdgeCost ? weightOf(ensureTargetMat(t).edge, t.t * eDist) : t.t * eDist) + snapTerm;
                let arr = goalBounds.get(t._u);
                if (!arr) goalBounds.set(t._u, arr = []);
                arr.push(extra);
              }
              if (revOk) {
                pending.add(t._v);
                const extra = (hasEdgeCost ? weightOf(ensureTargetMat(t).edge, (1 - t.t) * eDist) : (1 - t.t) * eDist) + snapTerm;
                let arr = goalBounds.get(t._v);
                if (!arr) goalBounds.set(t._v, arr = []);
                arr.push(extra);
              }
            }
            // Check direct same-edge segments to tighten initial bestBound.
            for (const t of validReachable) {
              const deps = startsByEdge.get(t._edgeId);
              if (!deps) continue;
              for (const dep of deps) {
                const { edge, t: st } = dep;
                const fwd = t.t >= st;
                if ((fwd && edge.forward || t.t <= st && edge.reverse) && segmentAccept(edge, st, t.t)) {
                  const candTotal = approachCost(dep) + weightOf(edge, Math.abs(t.t - st) * edge.distance) + TARGET_SNAP_WEIGHT * t.horizontalDistance;
                  if (candTotal < bestBound) bestBound = candTotal;
                }
              }
            }
          } else if (!graph.hasOneWay && !hasCustomSegmentAccept) {
            // Every validReachable target is guaranteed reachable -> only the closest snap tier can win!
            const bestSnap = validReachable[0].horizontalDistance;
            const tier0 = [];
            for (let i = 0; i < validReachable.length; i++) {
              if (validReachable[i].horizontalDistance <= bestSnap + 1e-7) tier0.push(validReachable[i]);
              else break;
            }
            useAStar = true;
            if (tier0.length === 1) {
              heuristicKind = 1;
              hx = tier0[0]._raw ? tier0[0]._raw.qx : tier0[0].point.x;
              hz = tier0[0]._raw ? tier0[0]._raw.qz : tier0[0].point.z;
            } else if (tier0.length <= 4) {
              heuristicKind = 2;
              hPtsX = tier0.map((t) => (t._raw ? t._raw.qx : t.point.x));
              hPtsZ = tier0.map((t) => (t._raw ? t._raw.qz : t.point.z));
            } else {
              heuristicKind = 3;
              hx = tx; hz = tz; hSlack = bestSnap;
            }
            goalBounds = new Map();
            for (const t of tier0) {
              const flags = getEdgeFlagsForId(t._edgeId);
              const eDist = getEdgeDistForId(t._edgeId);
              if (flags & 1) {
                pending.add(t._u);
                const extra = hasEdgeCost ? weightOf(ensureTargetMat(t).edge, t.t * eDist) : t.t * eDist;
                let arr = goalBounds.get(t._u);
                if (!arr) goalBounds.set(t._u, arr = []);
                arr.push(extra);
              }
              if (flags & 2) {
                pending.add(t._v);
                const extra = hasEdgeCost ? weightOf(ensureTargetMat(t).edge, (1 - t.t) * eDist) : (1 - t.t) * eDist;
                let arr = goalBounds.get(t._v);
                if (!arr) goalBounds.set(t._v, arr = []);
                arr.push(extra);
              }
            }
            for (const t of tier0) {
              const deps = startsByEdge.get(t._edgeId);
              if (!deps) continue;
              for (const dep of deps) {
                const { edge, t: st } = dep;
                const fwd = t.t >= st;
                if ((fwd && edge.forward) || (t.t <= st && edge.reverse)) {
                  const candTotal = approachCost(dep) + weightOf(edge, Math.abs(t.t - st) * edge.distance);
                  if (candTotal < bestBound) bestBound = candTotal;
                }
              }
            }
          } else {
            // One-way or custom segmentAccept with A*: admissible ball heuristic over all reachableTargets.
            let maxSnapR = 0;
            for (const t of reachableTargets) {
              if (t.horizontalDistance > maxSnapR) maxSnapR = t.horizontalDistance;
              const flags = getEdgeFlagsForId(t._edgeId);
              if (flags & 1) pending.add(t._u);
              if (flags & 2) pending.add(t._v);
            }
            useAStar = true;
            heuristicKind = 3;
            hx = tx; hz = tz; hSlack = maxSnapR;
          }
        } else {
          // Dijkstra settlement with component-filtered pending set.
          for (const t of reachableTargets) {
            const flags = getEdgeFlagsForId(t._edgeId);
            if (flags & 1) pending.add(t._u);
            if (flags & 2) pending.add(t._v);
          }
        }
      }

      const evalH = (u) => {
        if (!useAStar) return 0;
        const ux = u < baseN ? baseNodeX[u] : localNodeX[u - baseN];
        const uz = u < baseN ? baseNodeZ[u] : localNodeZ[u - baseN];
        if (heuristicKind === 1) return Math.hypot(ux - hx, uz - hz);
        if (heuristicKind === 3) {
          const d = Math.hypot(ux - hx, uz - hz) - hSlack;
          return d > 0 ? d : 0;
        }
        let best = Math.hypot(ux - hPtsX[0], uz - hPtsZ[0]);
        for (let i = 1; i < hPtsX.length; i++) {
          const d = Math.hypot(ux - hPtsX[i], uz - hPtsZ[i]);
          if (d < best) best = d;
        }
        return best;
      };

      const seed = (idx, cost, segment, departure) => {
        if (seenGen[idx] === gen && cost >= dist[idx]) return;
        seenGen[idx] = gen;
        dist[idx] = cost;
        prevNode[idx] = -1;
        prevEdge[idx] = -1;
        seeds.set(idx, { segment, departure });
        heapPush(idx, cost, cost + evalH(idx));
      };

      for (const departure of starts) {
        const { edge, t } = departure;
        const cost = approachCost(departure);
        if (edge.forward && segmentAccept(edge, t, 1)) {
          seed(departure._v, cost + weightOf(edge, (1 - t) * edge.distance), routeSegment(edge, t, 1), departure);
        }
        if (edge.reverse && segmentAccept(edge, t, 0)) {
          seed(departure._u, cost + weightOf(edge, t * edge.distance), routeSegment(edge, t, 0), departure);
        }
      }

      let paused = null;

      function* expand(stopAtTargets) {
        while (paused || hSize > 0) {
          let u, popG, popF;
          if (paused) {
            u = paused.u; popG = paused.g; popF = paused.f;
            paused = null;
          } else {
            u = hNode[0]; popF = hF[0]; popG = hG[0];
            hSize--;
            if (hSize > 0) {
              const lastN = hNode[hSize], lastF = hF[hSize], lastG = hG[hSize];
              let i = 0;
              while (true) {
                const left = (i << 1) + 1;
                if (left >= hSize) break;
                const right = left + 1;
                const child = (right < hSize && hF[right] < hF[left]) ? right : left;
                if (hF[child] >= lastF) break;
                hNode[i] = hNode[child]; hF[i] = hF[child]; hG[i] = hG[child];
                i = child;
              }
              hNode[i] = lastN; hF[i] = lastF; hG[i] = lastG;
            }
          }
          if (seenGen[u] !== gen || popG !== dist[u]) continue;

          if (stopAtTargets) {
            if (goalBounds && popF > bestBound + 1e-7) {
              paused = { u, g: popG, f: popF };
              if (canYield) yield;
              return;
            }
            if (goalBounds) {
              const extras = goalBounds.get(u);
              if (extras) {
                for (let i = 0; i < extras.length; i++) {
                  const total = popG + extras[i];
                  if (total < bestBound) bestBound = total;
                }
              }
            }
            if (pending.delete(u) && pending.size === 0) {
              paused = { u, g: popG, f: popF };
              if (canYield) yield; // Check cancellation before evaluating the final projections.
              return;
            }
          }

          if (adjacencyPatched) {
            const adjList = graph.adjacency.get(graph._getNodeId(u)) ?? [];
            for (let k = 0; k < adjList.length; k++) {
              if (canYield && ++processed % 128 === 0) yield;
              const adj = adjList[k];
              const graphEdge = graph._getEdgeObj(adj.edgeId);
              if (hasCustomSegmentAccept && !segmentAccept(graphEdge, adj.forward ? 0 : 1, adj.forward ? 1 : 0)) continue;
              const nextCost = popG + (hasEdgeCost ? weightOf(graphEdge, adj.distance) : adj.distance);
              const v = graph._lookupNodeIdx(adj.id);
              if (seenGen[v] === gen && nextCost >= dist[v]) continue;
              seenGen[v] = gen;
              dist[v] = nextCost;
              prevNode[v] = u;
              prevEdge[v] = (adj.edgeId << 1) | (adj.forward ? 1 : 0);
              seeds.delete(v);
              heapPush(v, nextCost, nextCost + evalH(v));
            }
            continue;
          }

          // Fast CSR base adjacency loop
          if (u < baseN) {
            const startK = baseAdjHead[u], endK = baseAdjHead[u + 1];
            for (let k = startK; k < endK; k++) {
              const packed = baseAdjEdge[k];
              const e = packed >>> 1;
              if (replacedBaseEdges && replacedBaseEdges.has(e)) continue;
              if (canYield && ++processed % 128 === 0) yield;
              let nextCost;
              if (needEdgeObjInLoop) {
                const fwd = (packed & 1) !== 0;
                const graphEdge = getBaseEdgeForCallback(e);
                if (hasCustomSegmentAccept && !segmentAccept(graphEdge, fwd ? 0 : 1, fwd ? 1 : 0)) continue;
                nextCost = popG + (hasEdgeCost ? weightOf(graphEdge, baseEdgeDist[e]) : baseEdgeDist[e]);
              } else {
                nextCost = popG + baseEdgeDist[e];
              }
              const v = baseAdjTo[k];
              if (seenGen[v] === gen && nextCost >= dist[v]) continue;
              seenGen[v] = gen;
              dist[v] = nextCost;
              prevNode[v] = u;
              prevEdge[v] = packed;
              if (seeds.size > 0) seeds.delete(v);
              heapPush(v, nextCost, nextCost + evalH(v));
            }
          }

          // Local overlay adjacency loop (only for overlay nodes with local edges)
          if (localAdjMap) {
            const loc = localAdjMap.get(u);
            if (loc) {
              for (let k = 0; k < loc.length; k++) {
                if (canYield && ++processed % 128 === 0) yield;
                const item = loc[k];
                let nextCost;
                if (needEdgeObjInLoop) {
                  const graphEdge = graph._getEdgeObj(item.pubId);
                  if (hasCustomSegmentAccept && !segmentAccept(graphEdge, item.forward ? 0 : 1, item.forward ? 1 : 0)) continue;
                  nextCost = popG + (hasEdgeCost ? weightOf(graphEdge, item.dist) : item.dist);
                } else {
                  nextCost = popG + item.dist;
                }
                const v = item.to;
                if (seenGen[v] === gen && nextCost >= dist[v]) continue;
                seenGen[v] = gen;
                dist[v] = nextCost;
                prevNode[v] = u;
                prevEdge[v] = (item.pubId << 1) | (item.forward ? 1 : 0);
                if (seeds.size > 0) seeds.delete(v);
                heapPush(v, nextCost, nextCost + evalH(v));
              }
            }
          }
        }
      }

      yield* expand(pending.size > 0 || (goalBounds != null && bestBound < Infinity));

      let bestRoute = null;
      let bestTarget = null;
      let bestFallbackRoute = null;
      let bestFallbackTarget = null;
      let bestBlockedLeg = null;
      let rejectedEndGapCount = 0;
      let rejectedEndTraceCount = 0;

      const consider = (target, route) => {
        const endGap = target.horizontalDistance;
        if (Number.isFinite(maxTargetSnapDistance) && endGap > maxTargetSnapDistance) {
          rejectedEndGapCount++;
          if (isBetterCandidate(target, route, bestFallbackTarget, bestFallbackRoute)) {
            bestFallbackRoute = route; bestFallbackTarget = target; bestBlockedLeg = null;
          }
          return;
        }
        if (endTraceCache && (requireClearEnd || endGap > 0.25)) {
          const endPoint = pointOf(target.point);
          const finalLeg = checkEndTrace(endPoint);
          const reachedPoint = finalLeg?.last && Number.isFinite(finalLeg.last.x) && Number.isFinite(finalLeg.last.z)
            ? finalLeg.last
            : endPoint;
          const reachedGap = horizontalDistance(reachedPoint, targetPosition);
          const withinInteraction = Number.isFinite(effectiveInteractionLimit) && reachedGap <= effectiveInteractionLimit;
          const acceptedFinalLeg = Boolean(finalLeg?.allowed && (!Number.isFinite(effectiveInteractionLimit) || withinInteraction))
            || (!requireClearEnd && withinInteraction && Boolean(finalLeg?.last) && Number.isFinite(finalLeg.last.x) && Number.isFinite(finalLeg.last.z));
          if (!acceptedFinalLeg) {
            rejectedEndTraceCount++;
            if (isBetterCandidate(target, route, bestFallbackTarget, bestFallbackRoute)) {
              bestFallbackRoute = route;
              bestFallbackTarget = target;
              bestBlockedLeg = finalLeg?.allowed
                ? { allowed: false, reason: 'target-outside-interaction-range', last: reachedPoint }
                : (finalLeg ?? { allowed: false, reason: 'target-final-leg-blocked' });
            }
            return;
          }
          const evaluatedTarget = {
            ...target,
            reachedPoint: pointOf(reachedPoint),
            reachedGap,
            finalLegLength: horizontalDistance(endPoint, reachedPoint),
          };
          if (isBetterCandidate(evaluatedTarget, route, bestTarget, bestRoute)) {
            bestRoute = route; bestTarget = evaluatedTarget;
          }
          return;
        } else if (!endTraceCache && Number.isFinite(effectiveInteractionLimit) && endGap > effectiveInteractionLimit) {
          rejectedEndGapCount++;
          if (isBetterCandidate(target, route, bestFallbackTarget, bestFallbackRoute)) {
            bestFallbackRoute = route; bestFallbackTarget = target; bestBlockedLeg = null;
          }
          return;
        }
        if (isBetterCandidate(target, route, bestTarget, bestRoute)) {
          bestRoute = route; bestTarget = target;
        }
      };

      const targetsToEval = canSettle ? reachableTargets : targets;
      for (const target of targetsToEval) {
        if (canYield && ++processed % 128 === 0) yield;
        if (bestTarget && !endTraceCache) {
          if (compareByTotalDistance) {
            if (TARGET_SNAP_WEIGHT * target.horizontalDistance > bestRoute.distance + TARGET_SNAP_WEIGHT * bestTarget.horizontalDistance + 1e-7) break;
          } else if (target.horizontalDistance > bestTarget.horizontalDistance + 1e-7) {
            break;
          }
        }
        // A direct segment on the same real edge is valid only in its travel direction.
        const sameEdgeDeps = startsByEdge.get(target._edgeId);
        if (sameEdgeDeps) {
          const matTarget = ensureTargetMat(target);
          for (const departure of sameEdgeDeps) {
            const { edge, t } = departure, forward = matTarget.t >= t;
            if ((forward && edge.forward || matTarget.t <= t && edge.reverse) && segmentAccept(edge, t, matTarget.t)) {
              consider(matTarget, {
                departure, distance: approachCost(departure) + weightOf(edge, Math.abs(matTarget.t - t) * edge.distance),
                points: dedupePoints([departure.point, matTarget.point]), segments: [routeSegment(edge, t, matTarget.t)],
                startNodeId: forward ? edge.fromId : edge.toId, targetNodeId: forward ? edge.toId : edge.fromId,
              });
            }
          }
        }

        const flags = getEdgeFlagsForId(target._edgeId);
        const uSeen = (flags & 1) !== 0 && seenGen[target._u] === gen;
        const vSeen = (flags & 2) !== 0 && seenGen[target._v] === gen;
        if (!uSeen && !vSeen) continue;

        const matTarget = ensureTargetMat(target);
        const targetOptions = [];
        if (uSeen && segmentAccept(matTarget.edge, 0, matTarget.t)) {
          targetOptions.push({ idx: matTarget._u, id: matTarget.edge.fromId, cost: weightOf(matTarget.edge, matTarget.t * matTarget.edge.distance), fromT: 0 });
        }
        if (vSeen && segmentAccept(matTarget.edge, 1, matTarget.t)) {
          targetOptions.push({ idx: matTarget._v, id: matTarget.edge.toId, cost: weightOf(matTarget.edge, (1 - matTarget.t) * matTarget.edge.distance), fromT: 1 });
        }
        for (const option of targetOptions) {
          const routeCost = dist[option.idx];
          if (!Number.isFinite(routeCost)) continue;
          const total = routeCost + option.cost;
          if (bestTarget && !endTraceCache) {
            if (compareByTotalDistance) {
              if (total + TARGET_SNAP_WEIGHT * matTarget.horizontalDistance >= bestRoute.distance + TARGET_SNAP_WEIGHT * bestTarget.horizontalDistance - 1e-7) continue;
            } else {
              if (matTarget.horizontalDistance > bestTarget.horizontalDistance + 1e-7) continue;
              if (Math.abs(matTarget.horizontalDistance - bestTarget.horizontalDistance) <= 1e-7 && total >= bestRoute.distance - 1e-7) continue;
            }
          }
          const idxPath = [option.idx];
          let cur = option.idx;
          while (!seeds.has(cur)) {
            const p = prevNode[cur];
            if (p < 0) { idxPath.length = 0; break; }
            idxPath.push(p);
            cur = p;
          }
          if (!idxPath.length) continue;
          idxPath.reverse();
          const rootIdx = idxPath[0];
          const { segment, departure } = seeds.get(rootIdx);
          const pts = new Array(idxPath.length + 2);
          pts[0] = departure.point;
          for (let i = 0; i < idxPath.length; i++) pts[i + 1] = pointOf(graph._getNodeObj(idxPath[i]));
          pts[idxPath.length + 1] = matTarget.point;
          const segs = new Array(idxPath.length + 1);
          segs[0] = segment;
          for (let i = 1; i < idxPath.length; i++) {
            const packed = prevEdge[idxPath[i]];
            const eId = packed >>> 1;
            const fwd = (packed & 1) !== 0;
            segs[i] = routeSegment(graph._getEdgeObj(eId), fwd ? 0 : 1, fwd ? 1 : 0);
          }
          segs[idxPath.length] = routeSegment(matTarget.edge, option.fromT, matTarget.t);
          consider(matTarget, {
            departure, distance: total, points: dedupePoints(pts), segments: segs,
            startNodeId: graph._getNodeId(rootIdx), targetNodeId: option.id,
          });
        }
      }

      // All final intervals may be excluded. Resume expansion for the nearest-point scan.
      if (paused && !bestRoute && !bestFallbackRoute) {
        yield* expand(false);
      }

      let finalVisited = null;
      if (!bestRoute && !bestFallbackRoute) {
        finalVisited = [];
        for (let i = 0; i < graph.nodeCount; i++) {
          if (seenGen[i] === gen) finalVisited.push(i);
        }
      }

      return {
        bestRoute, bestTarget, bestFallbackRoute, bestFallbackTarget, bestBlockedLeg,
        rejectedEndGapCount, rejectedEndTraceCount,
        visited: finalVisited, gen, starts, approachCost, startComps, useRingFallback: false,
      };
    }

    let outcome = yield* searchFromStarts(allStarts ? qualifiedStarts : [qualifiedStarts[0]], allStarts);
    let mergedVisitedSet = null;
    let mergedStartComps = outcome.startComps;
    let useRingFallback = outcome.useRingFallback;

    if (!outcome.bestRoute && !allStarts && qualifiedStarts.length > 1 && (hasCustomStartAccept || qualifiedStarts[0].horizontalDistance > 1e-6)) {
      const primaryVisited = outcome.visited;
      const secondary = yield* searchFromStarts(qualifiedStarts.slice(1), true);
      if (secondary.bestRoute) {
        outcome = secondary;
        useRingFallback = false;
      } else if (!outcome.bestFallbackRoute && secondary.bestFallbackRoute) {
        outcome = secondary;
        useRingFallback = false;
      } else {
        useRingFallback = useRingFallback && secondary.useRingFallback;
        mergedStartComps = new Set([...outcome.startComps, ...secondary.startComps]);
        if (!useRingFallback) {
          mergedVisitedSet = new Set();
          if (primaryVisited) for (let i = 0; i < primaryVisited.length; i++) mergedVisitedSet.add(primaryVisited[i]);
          if (secondary.visited) for (let i = 0; i < secondary.visited.length; i++) mergedVisitedSet.add(secondary.visited[i]);
        }
        outcome.starts = qualifiedStarts;
      }
    }

    const startToTargetDirect = horizontalDistance(startPosition, targetPosition);
    const progressMeta = (pt, remDist) => {
      const moved = pt ? horizontalDistance(startPosition, pt) : 0;
      const zeroProgress = !pt || moved < 0.5 || (Number.isFinite(remDist) && remDist >= startToTargetDirect - 0.5);
      return {
        remainingDistance: Number.isFinite(remDist) ? remDist : startToTargetDirect,
        zeroProgress,
        nearestPointDisabled: zeroProgress,
      };
    };

    const { bestRoute, bestTarget, bestFallbackRoute, bestFallbackTarget, bestBlockedLeg, rejectedEndGapCount, rejectedEndTraceCount, starts, approachCost } = outcome;
    if (!bestRoute) {
      if (bestFallbackRoute) {
        const endPoint = pointOf(bestFallbackTarget.point);
        const endGap = bestFallbackTarget.horizontalDistance;
        const routeDist = bestFallbackRoute.distance - approachCost(bestFallbackRoute.departure);
        if (bestBlockedLeg) {
          const lastPt = bestBlockedLeg.last && Number.isFinite(bestBlockedLeg.last.x) && Number.isFinite(bestBlockedLeg.last.z)
            ? pointOf({ x: bestBlockedLeg.last.x, y: Number.isFinite(bestBlockedLeg.last.y) ? bestBlockedLeg.last.y : endPoint.y, z: bestBlockedLeg.last.z })
            : endPoint;
          const rem = horizontalDistance(lastPt, targetPosition);
          return empty(bestBlockedLeg.reason ?? 'target-final-leg-blocked', {
            ...endpointMeta(bestFallbackTarget, bestFallbackRoute.departure),
            lastReachablePoint: lastPt,
            alternativePoint: lastPt,
            lastReachableDistance: rem,
            ...progressMeta(lastPt, rem),
            partialPoints: bestFallbackRoute.points,
            partialDistance: routeDist,
            exactTargetReached: false,
            routeDiagnostics: {
              startCandidates: withinStartDistance.length,
              qualifiedStarts: qualifiedStarts.length,
              targetCandidates: nearbyTargetCount,
              qualifiedTargets: targets.length,
              rejectedEndGapCount,
              rejectedEndTraceCount,
            },
          });
        }
        return empty('target-off-road-unreachable', {
          ...endpointMeta(bestFallbackTarget, bestFallbackRoute.departure),
          lastReachablePoint: endPoint,
          alternativePoint: endPoint,
          lastReachableDistance: endGap,
          ...progressMeta(endPoint, endGap),
          partialPoints: bestFallbackRoute.points,
          partialDistance: routeDist,
          exactTargetReached: false,
          routeDiagnostics: {
            startCandidates: withinStartDistance.length,
            qualifiedStarts: qualifiedStarts.length,
            targetCandidates: nearbyTargetCount,
            qualifiedTargets: targets.length,
            rejectedEndGapCount,
            rejectedEndTraceCount,
          },
        });
      }

      let closestPoint = pointOf(start.point);
      let closestDist = horizontalDistance(closestPoint, targetPosition);
      const useTargetY = finiteY(targetPosition);
      const targetY = useTargetY ? Number(targetPosition.y) : 0;
      const considerReachablePoint = (pt) => {
        if (useTargetY && Math.abs(pt.y - targetY) > maxTargetVertical) return;
        const d = horizontalDistance(pt, targetPosition);
        if (d < closestDist) { closestDist = d; closestPoint = pointOf(pt); }
      };
      const considerReachableSpan = (edge, tMin, tMax) => {
        const dx = edge.to.x - edge.from.x, dz = edge.to.z - edge.from.z;
        const lenSq = dx * dx + dz * dz;
        const rawT = lenSq > 0 ? ((tx - edge.from.x) * dx + (tz - edge.from.z) * dz) / lenSq : tMin;
        const clampedT = Math.max(tMin, Math.min(tMax, rawT));
        considerReachablePoint(edgePoint(edge, clampedT));
      };
      for (const departure of starts) {
        considerReachablePoint(departure.point);
        if (departure.edge.forward && segmentAccept(departure.edge, departure.t, 1)) considerReachableSpan(departure.edge, departure.t, 1);
        if (departure.edge.reverse && segmentAccept(departure.edge, departure.t, 0)) considerReachableSpan(departure.edge, 0, departure.t);
      }

      if (useRingFallback) {
        const ringRes = nearestPointInComponentsRing(graph, targetPosition, mergedStartComps, maxTargetVertical, closestPoint, closestDist, scratch);
        closestPoint = ringRes.closestPoint;
        closestDist = ringRes.closestDist;
      } else {
        const visitedIter = mergedVisitedSet ? [...mergedVisitedSet] : (outcome.visited ?? []);
        const isVisited = mergedVisitedSet
          ? (idx) => mergedVisitedSet.has(idx)
          : (idx) => scratch.seenGen[idx] === outcome.gen;

        for (let vi = 0; vi < visitedIter.length; vi++) {
          if (canYield && ++processed % 256 === 0) yield;
          const u = visitedIter[vi];
          const node = nodesPatched ? graph.nodes.get(graph._getNodeId(u)) : graph._getNodeObj(u);
          if (!node) continue;
          considerReachablePoint(node);
          const nodeDistToTarget = horizontalDistance(node, targetPosition);

          if (u < baseN) {
            for (let k = baseAdjHead[u], end = baseAdjHead[u + 1]; k < end; k++) {
              const packed = baseAdjEdge[k];
              const e = packed >>> 1;
              if (replacedBaseEdges && replacedBaseEdges.has(e)) continue;
              const v = baseAdjTo[k];
              if (!isVisited(v)) continue;
              if (nodeDistToTarget - baseEdgeDist[e] >= closestDist) continue;
              const edge = graph._getEdgeObj(e);
              const fwd = (packed & 1) !== 0;
              if (hasCustomSegmentAccept && !segmentAccept(edge, fwd ? 0 : 1, fwd ? 1 : 0)) continue;
              considerReachableSpan(edge, 0, 1);
            }
          }
          if (localAdjMap) {
            const loc = localAdjMap.get(u);
            if (loc) {
              for (let k = 0; k < loc.length; k++) {
                const item = loc[k];
                if (!isVisited(item.to)) continue;
                if (nodeDistToTarget - item.dist >= closestDist) continue;
                const edge = graph._getEdgeObj(item.pubId);
                if (hasCustomSegmentAccept && !segmentAccept(edge, item.forward ? 0 : 1, item.forward ? 1 : 0)) continue;
                considerReachableSpan(edge, 0, 1);
              }
            }
          }
        }
      }

      return empty('disconnected-road-network', {
        ...endpointMeta(targets[0]),
        lastReachablePoint: closestPoint,
        alternativePoint: closestPoint,
        lastReachableDistance: closestDist,
        ...progressMeta(closestPoint, closestDist),
      });
    }

    const endPoint = pointOf(bestTarget.point);
    const endGap = bestTarget.horizontalDistance;
    const segments = bestRoute.segments.filter((s) => Math.hypot(s.from.x - s.to.x, s.from.y - s.to.y, s.from.z - s.to.z) > 1e-7);
    const routeDist = hasEdgeCost
      ? segments.reduce((sum, s) => sum + s.distance, 0)
      : bestRoute.distance - approachCost(bestRoute.departure);
    return {
      points: bestRoute.points, segments, distance: routeDist, reachable: true, reason: null,
      lastReachablePoint: endPoint, exactTargetReached: endGap <= 0.25,
      startNodeId: bestRoute.startNodeId, targetNodeId: bestRoute.targetNodeId, ...endpointMeta(bestTarget, bestRoute.departure),
      routeDiagnostics: {
        startCandidates: withinStartDistance.length,
        qualifiedStarts: qualifiedStarts.length,
        targetCandidates: nearbyTargetCount,
        qualifiedTargets: targets.length,
        rejectedEndGapCount,
        rejectedEndTraceCount,
        compareByTotalDistance: Boolean(compareByTotalDistance),
        startEdgeNetwork: bestRoute.departure.edge.network ?? null,
        targetEdgeNetwork: bestTarget.edge.network ?? null,
        totalWithApproachDistance: bestRoute.departure.horizontalDistance + routeDist + endGap,
      },
    };
  } finally {
    graph._releaseScratch(scratch);
  }
}

export function findRoute(graph, start, target, options) {
  if (graph && !graph._isCsr) {
    if (!graph.nodes?.size || !graph.edges?.length) {
      return { points: [], distance: 0, reachable: false, reason: 'no-road-graph', lastReachablePoint: null };
    }
    graph = buildGraph({
      nodes: [...graph.nodes.values()].map((n) => [n.id, n.x, n.y, n.z, n]),
      edges: graph.edges.map((e) => [e.fromId, e.toId, e.distance, !e.reverse, e]),
      snapRadius: graph.snapRadius,
    });
  }
  const work = routeSearchCsr(graph, start, target, options, true, null, false);
  try {
    let step;
    do { step = work.next(); } while (!step.done);
    return step.value;
  } finally {
    work.return?.();
  }
}

export async function findRouteAsync(graph, start, target, { checkpoint, ...options } = {}) {
  if (graph && !graph._isCsr) {
    if (!graph.nodes?.size || !graph.edges?.length) {
      return { points: [], distance: 0, reachable: false, reason: 'no-road-graph', lastReachablePoint: null };
    }
    graph = buildGraph({
      nodes: [...graph.nodes.values()].map((n) => [n.id, n.x, n.y, n.z, n]),
      edges: graph.edges.map((e) => [e.fromId, e.toId, e.distance, !e.reverse, e]),
      snapRadius: graph.snapRadius,
    });
  }
  const work = routeSearchCsr(graph, start, target, options, !checkpoint, null, Boolean(checkpoint));
  try {
    let step;
    do { if (checkpoint) await checkpoint(); step = work.next(); } while (!step.done);
    return step.value;
  } finally {
    work.return?.();
  }
}

/**
 * Evaluate multiple real entrance candidates for a destination and return the
 * shortest physically reachable route whose endpoint actually enters the
 * interaction range. Never disguises a distant nearest point as direct arrival.
 * Reuses start edge projection across candidates sharing the same start & radius.
 */
export function findMultiCandidateRoute(graph, start, candidates, options = {}) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.z))) : [];
  if (!list.length) {
    return { points: [], distance: 0, reachable: false, reason: 'no-target-candidates', lastReachablePoint: null, alternativePoint: null, candidateAttempts: [] };
  }
  let precomputedStart = null;
  if (graph?._isCsr && graph.nodeCount > 0 && graph.edgeCount > 0 && typeof options !== 'function' && start && Number.isFinite(Number(start.x)) && Number.isFinite(Number(start.z))) {
    const maxStartDistance = options?.maxStartDistance ?? 4;
    const searchRadius = Math.max(maxStartDistance, graph.snapRadius ?? 150);
    const sp = queryNearbyProjectionsCsr(graph, start, searchRadius, { trackNearest: true, maxKeepHorizontal: maxStartDistance });
    precomputedStart = { withinStartDistance: sp.found, nearest: sp.nearest };
  }
  let bestReachable = null;
  let bestFallback = null;
  const attempts = [];
  for (let i = 0; i < list.length; i++) {
    const cand = list[i];
    const perOptions = typeof options === 'function' ? options(cand, i) : options;
    let res;
    if (precomputedStart && graph._isCsr) {
      const work = routeSearchCsr(graph, start, cand, perOptions, true, precomputedStart, false);
      try {
        let step;
        do { step = work.next(); } while (!step.done);
        res = step.value;
      } finally {
        work.return?.();
      }
    } else {
      res = findRoute(graph, start, cand, perOptions);
    }
    attempts.push({
      index: i,
      candidateId: cand.id ?? cand.kind ?? `candidate-${i}`,
      reachable: Boolean(res.reachable),
      reason: res.reason ?? null,
      distance: Number.isFinite(res.distance) ? res.distance : null,
      targetSnapDistance: res.targetSnapDistance ?? null,
      lastReachableDistance: res.lastReachableDistance ?? null,
    });
    if (res.reachable) {
      const score = (res.distance ?? Infinity) + (res.targetSnapDistance ?? 0);
      if (!bestReachable || score < bestReachable.score) {
        bestReachable = { score, candidate: cand, route: res };
      }
    } else if (res.lastReachablePoint) {
      const rem = Number.isFinite(res.lastReachableDistance) ? res.lastReachableDistance : Infinity;
      if (!bestFallback || rem < bestFallback.rem) {
        bestFallback = { rem, candidate: cand, route: res };
      }
    }
  }
  if (bestReachable) {
    return {
      ...bestReachable.route,
      selectedCandidate: bestReachable.candidate,
      candidateAttempts: attempts,
    };
  }
  const fallback = bestFallback?.route ?? {
    points: [], distance: 0, reachable: false, reason: attempts[0]?.reason ?? 'disconnected-road-network',
    lastReachablePoint: null, lastReachableDistance: null,
  };
  return {
    ...fallback,
    reachable: false,
    alternativePoint: fallback.alternativePoint ?? fallback.lastReachablePoint ?? null,
    candidateAttempts: attempts,
  };
}

export async function findMultiCandidateRouteAsync(graph, start, candidates, options = {}) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.z))) : [];
  if (!list.length) {
    return { points: [], distance: 0, reachable: false, reason: 'no-target-candidates', lastReachablePoint: null, alternativePoint: null, candidateAttempts: [] };
  }
  let precomputedStart = null;
  if (graph?._isCsr && graph.nodeCount > 0 && graph.edgeCount > 0 && typeof options !== 'function' && start && Number.isFinite(Number(start.x)) && Number.isFinite(Number(start.z))) {
    const maxStartDistance = options?.maxStartDistance ?? 4;
    const searchRadius = Math.max(maxStartDistance, graph.snapRadius ?? 150);
    const sp = queryNearbyProjectionsCsr(graph, start, searchRadius, { trackNearest: true, maxKeepHorizontal: maxStartDistance });
    precomputedStart = { withinStartDistance: sp.found, nearest: sp.nearest };
  }
  let bestReachable = null;
  let bestFallback = null;
  const attempts = [];
  for (let i = 0; i < list.length; i++) {
    const cand = list[i];
    const perOptions = typeof options === 'function' ? options(cand, i) : options;
    let res;
    if (precomputedStart && graph._isCsr) {
      const { checkpoint, ...rest } = perOptions ?? {};
      const work = routeSearchCsr(graph, start, cand, rest, !checkpoint, precomputedStart, Boolean(checkpoint));
      try {
        let step;
        do { if (checkpoint) await checkpoint(); step = work.next(); } while (!step.done);
        res = step.value;
      } finally {
        work.return?.();
      }
    } else {
      res = await findRouteAsync(graph, start, cand, perOptions);
    }
    attempts.push({
      index: i,
      candidateId: cand.id ?? cand.kind ?? `candidate-${i}`,
      reachable: Boolean(res.reachable),
      reason: res.reason ?? null,
      distance: Number.isFinite(res.distance) ? res.distance : null,
      targetSnapDistance: res.targetSnapDistance ?? null,
      lastReachableDistance: res.lastReachableDistance ?? null,
    });
    if (res.reachable) {
      const score = (res.distance ?? Infinity) + (res.targetSnapDistance ?? 0);
      if (!bestReachable || score < bestReachable.score) {
        bestReachable = { score, candidate: cand, route: res };
      }
    } else if (res.lastReachablePoint) {
      const rem = Number.isFinite(res.lastReachableDistance) ? res.lastReachableDistance : Infinity;
      if (!bestFallback || rem < bestFallback.rem) {
        bestFallback = { rem, candidate: cand, route: res };
      }
    }
  }
  if (bestReachable) {
    return {
      ...bestReachable.route,
      selectedCandidate: bestReachable.candidate,
      candidateAttempts: attempts,
    };
  }
  const fallback = bestFallback?.route ?? {
    points: [], distance: 0, reachable: false, reason: attempts[0]?.reason ?? 'disconnected-road-network',
    lastReachablePoint: null, lastReachableDistance: null,
  };
  return {
    ...fallback,
    reachable: false,
    alternativePoint: fallback.alternativePoint ?? fallback.lastReachablePoint ?? null,
    candidateAttempts: attempts,
  };
}

/**
 * Create a cancellable client for src/route-worker.mjs with automatic graceful fallback
 * when Web Workers are unavailable (Node test environments, restricted sandboxes).
 */
export function createRouteWorkerClient({
  createWorker = null,
  timeoutMs = 30000,
} = {}) {
  let worker = null;
  let nextId = 1;
  let disposed = false;
  const pending = new Map();

  const rejectAll = (err) => {
    for (const [id, entry] of pending) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(err);
      pending.delete(id);
    }
  };

  const ensureWorker = () => {
    if (disposed) throw new Error('Route worker client is disposed');
    if (worker) return worker;
    if (typeof createWorker === 'function') {
      worker = createWorker();
    } else if (typeof Worker === 'function') {
      worker = new Worker(new URL('./route-worker.mjs', import.meta.url), { type: 'module' });
    } else {
      return null;
    }
    worker.onmessage = (event) => {
      const msg = event?.data ?? {};
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (msg.cancelled) {
        const err = new Error('Route worker request cancelled');
        err.name = 'AbortError';
        err.cancelled = true;
        entry.reject(err);
      } else if (msg.success) {
        entry.resolve(msg);
      } else {
        entry.reject(new Error(msg.error || 'Route worker failed'));
      }
    };
    worker.onerror = (event) => {
      try { event?.preventDefault?.(); } catch {}
      const err = new Error(event?.message || 'Route worker error');
      const w = worker;
      worker = null;
      try { w?.terminate?.(); } catch {}
      rejectAll(err);
    };
    worker.onmessageerror = () => {
      const err = new Error('Route worker message deserialization error');
      const w = worker;
      worker = null;
      try { w?.terminate?.(); } catch {}
      rejectAll(err);
    };
    return worker;
  };

  const request = (type, payload, transfer) => {
    const w = ensureWorker();
    if (!w) return null;
    const id = nextId++;
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const timer = timeoutMs > 0 ? setTimeout(() => {
      if (pending.delete(id)) {
        try { w.postMessage({ id: nextId++, type: 'cancel', payload: { targetId: id } }); } catch {}
        reject(new Error(`Route worker request timed out (${type})`));
      }
    }, timeoutMs) : null;
    pending.set(id, { resolve, reject, timer });
    try {
      if (transfer && transfer.length) w.postMessage({ id, type, payload }, transfer);
      else w.postMessage({ id, type, payload });
    } catch (err) {
      pending.delete(id);
      if (timer) clearTimeout(timer);
      reject(err);
    }
    return {
      id,
      promise,
      cancel() {
        const entry = pending.get(id);
        if (!entry) return false;
        pending.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        try { w.postMessage({ id: nextId++, type: 'cancel', payload: { targetId: id } }); } catch {}
        const err = new Error('Route worker request cancelled');
        err.name = 'AbortError';
        err.cancelled = true;
        entry.reject(err);
        return true;
      },
    };
  };

  return {
    get available() { return !disposed && (typeof createWorker === 'function' || typeof Worker === 'function'); },
    loadUrl(url, { keepInWorker = false } = {}) {
      const resolvedUrl = (typeof globalThis.location?.href === 'string')
        ? new URL(url, globalThis.location.href).href
        : url;
      const req = request('loadUrl', { url: resolvedUrl, keepInWorker });
      if (!req) return null;
      return {
        id: req.id,
        cancel: req.cancel,
        promise: req.promise.then((msg) => ({
          graph: msg.csr ? deserializeGraphCSR(msg.csr) : null,
          nodeCount: msg.nodeCount,
          edgeCount: msg.edgeCount,
        })),
      };
    },
    init(data, { transferCsr = false } = {}) {
      const req = request('init', transferCsr ? { data, transferCsr: true } : data);
      if (!req) return null;
      return {
        id: req.id,
        cancel: req.cancel,
        promise: req.promise.then((msg) => ({
          nodeCount: msg.nodeCount,
          edgeCount: msg.edgeCount,
          graph: msg.csr ? deserializeGraphCSR(msg.csr) : null,
        })),
      };
    },
    findRoute(start, target, options) {
      const req = request('findRoute', { start, target, options });
      if (!req) return null;
      return { id: req.id, cancel: req.cancel, promise: req.promise.then((msg) => msg.result) };
    },
    findMultiCandidateRoute(start, candidates, options) {
      const req = request('findMultiCandidateRoute', { start, candidates, options });
      if (!req) return null;
      return { id: req.id, cancel: req.cancel, promise: req.promise.then((msg) => msg.result) };
    },
    dispose() {
      disposed = true;
      const w = worker;
      worker = null;
      rejectAll(new Error('Route worker disposed'));
      if (w) {
        try { w.postMessage({ id: nextId++, type: 'dispose' }); } catch {}
        try { w.terminate?.(); } catch {}
      }
    },
  };
}

/**
 * Fetch, parse, and compile a routing graph JSON off-thread in route-worker.mjs,
 * transferring compact CSR TypedArrays back with zero-copy and terminating the worker.
 * Returns null if Web Workers are unavailable so callers fall back cleanly to main thread.
 */
export async function loadGraphViaWorker(url, { createWorker = null, timeoutMs = 30000 } = {}) {
  if (typeof createWorker !== 'function') {
    if (typeof Worker !== 'function') return null;
    // Public esbuild bundles (scripts/lib/public-esm.mjs) strip src/ and only emit chunk-worker.
    // Skip a guaranteed-404 worker request and let ensureGraph fall back directly to cooperative CSR build.
    if (globalThis.__BLOCK_CHANGSHA_BUILD__?.bundled === true) return null;
  }
  const client = createRouteWorkerClient({ createWorker, timeoutMs });
  try {
    const req = client.loadUrl(url, { keepInWorker: false });
    if (!req) return null;
    const { graph } = await req.promise;
    return graph;
  } finally {
    client.dispose();
  }
}
