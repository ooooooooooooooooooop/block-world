export const DEFAULT_SPATIAL_CELL_SIZE = 16;

function validateBounds(minX, minZ, maxX, maxZ) {
  if (!Number.isFinite(minX) || !Number.isFinite(minZ) ||
      !Number.isFinite(maxX) || !Number.isFinite(maxZ) || minX > maxX || minZ > maxZ) {
    throw new RangeError('Spatial bounds must be finite and ordered');
  }
}

function fitsCellBudget(x0, z0, x1, z1, limit) {
  return Number.isSafeInteger(x0) && Number.isSafeInteger(x1) &&
    Number.isSafeInteger(z0) && Number.isSafeInteger(z1) &&
    (x1 - x0 + 1) * (z1 - z0 + 1) <= limit;
}

// In-place heapsort keeps large fallback results bounded without sort scratch space.
function siftDown(out, root, end) {
  const entry = out[root];
  for (let child = root * 2 + 1; child < end; child = root * 2 + 1) {
    if (child + 1 < end && out[child].order < out[child + 1].order) child++;
    if (entry.order >= out[child].order) break;
    out[root] = out[child];
    root = child;
  }
  out[root] = entry;
}

function sortByRegistration(out) {
  if (out.length <= 16) {
    for (let i = 1; i < out.length; i++) {
      const entry = out[i];
      let j = i;
      while (j > 0 && out[j - 1].order > entry.order) {
        out[j] = out[j - 1];
        j--;
      }
      out[j] = entry;
    }
    return;
  }
  for (let i = Math.floor(out.length / 2) - 1; i >= 0; i--) siftDown(out, i, out.length);
  for (let end = out.length - 1; end > 0; end--) {
    const last = out[end];
    out[end] = out[0];
    out[0] = last;
    siftDown(out, 0, end);
  }
}

// Bounds are inclusive world-space { minX, minZ, maxX, maxZ }.
// Queries return borrowed, read-only entries (including id and data) in registration order.
// Keep separate output buffers for overlapping uses and copy values for async consumers.
export function createSpatialGrid({
  cellSize = DEFAULT_SPATIAL_CELL_SIZE,
  enabled = true,
  maxCellsPerEntry = 256,
  maxQueryCells = 256,
  maxCandidateVisits = 4096,
} = {}) {
  if (!Number.isFinite(cellSize) || cellSize <= 0) throw new RangeError('Invalid spatial cell size');
  for (const limit of [maxCellsPerEntry, maxQueryCells, maxCandidateVisits]) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid spatial grid limit');
  }

  const columns = new Map(); // Numeric keys avoid building per-cell strings in queries.
  const entries = [];
  const staticEntries = new Map();
  const dynamicEntries = new Map();
  const owners = new Map();
  let nextOrder = 0;
  let queryStamp = 0;
  let oversizedEntries = 0;
  let overflowCount = 0;
  let lastCandidateCount = 0;
  let cellWrites = 0;

  function attach(entry) {
    const { x0, z0, x1, z1 } = entry;
    if (!fitsCellBudget(x0, z0, x1, z1, maxCellsPerEntry)) {
      oversizedEntries++;
      entry.oversized = true;
      return;
    }
    entry.oversized = false;
    for (let x = x0; x <= x1; x++) {
      let column = columns.get(x);
      if (!column) columns.set(x, column = new Map());
      for (let z = z0; z <= z1; z++) {
        let bucket = column.get(z);
        if (!bucket) column.set(z, bucket = []);
        bucket.push(entry);
        cellWrites++;
      }
    }
  }

  function detach(entry) {
    if (entry.oversized) {
      oversizedEntries--;
      return;
    }
    for (let x = entry.x0; x <= entry.x1; x++) {
      const column = columns.get(x);
      for (let z = entry.z0; z <= entry.z1; z++) {
        const bucket = column.get(z);
        bucket[bucket.indexOf(entry)] = bucket[bucket.length - 1];
        bucket.pop();
        if (bucket.length === 0) column.delete(z);
        cellWrites++;
      }
      if (column.size === 0) columns.delete(x);
    }
  }

  function upsert(index, id, bounds, owner, floor, yMin, yMax, data) {
    const { minX, minZ, maxX, maxZ } = bounds;
    validateBounds(minX, minZ, maxX, maxZ);
    if (!(yMin <= yMax)) throw new RangeError('Spatial height range must be ordered');
    const x0 = Math.floor(minX / cellSize);
    const z0 = Math.floor(minZ / cellSize);
    const x1 = Math.floor(maxX / cellSize);
    const z1 = Math.floor(maxZ / cellSize);
    let entry = index.get(id);
    const isNew = entry === undefined;
    if (isNew) {
      entry = { id, order: nextOrder++, slot: entries.length, lastStamp: 0, owner };
      entries.push(entry);
      index.set(id, entry);
    }
    const moved = isNew || entry.x0 !== x0 || entry.z0 !== z0 || entry.x1 !== x1 || entry.z1 !== z1;
    if (moved && !isNew) detach(entry);
    entry.minX = minX;
    entry.minZ = minZ;
    entry.maxX = maxX;
    entry.maxZ = maxZ;
    entry.floor = floor;
    entry.yMin = yMin;
    entry.yMax = yMax;
    entry.data = data;
    if (moved) {
      entry.x0 = x0;
      entry.z0 = z0;
      entry.x1 = x1;
      entry.z1 = z1;
      attach(entry);
    }
    return entry;
  }

  function unlink(index, entry) {
    detach(entry);
    const tail = entries[entries.length - 1];
    entries[entry.slot] = tail;
    tail.slot = entry.slot;
    entries.pop();
    index.delete(entry.id);
  }

  function registerStatic(id, bounds, { owner, floor, yMin = -Infinity, yMax = Infinity, data }) {
    if (owner == null) throw new TypeError('Static registration requires an owner');
    const previous = staticEntries.get(id);
    const entry = upsert(staticEntries, id, bounds, owner, floor, yMin, yMax, data);
    if (previous && owners.get(entry.owner) !== owners.get(owner)) {
      const oldGroup = owners.get(entry.owner);
      oldGroup.delete(entry);
      if (oldGroup.size === 0) owners.delete(entry.owner);
    }
    let group = owners.get(owner);
    if (!group) owners.set(owner, group = new Set());
    group.add(entry);
    entry.owner = owner;
    return entry;
  }

  function removeOwner(owner) {
    const group = owners.get(owner);
    if (!group) return 0;
    for (const entry of group) unlink(staticEntries, entry);
    owners.delete(owner);
    return group.size;
  }

  function upsertDynamic(id, bounds, options) {
    return upsert(dynamicEntries, id, bounds, undefined, options?.floor,
      options?.yMin ?? -Infinity, options?.yMax ?? Infinity, options?.data);
  }

  function removeDynamic(id) {
    const entry = dynamicEntries.get(id);
    if (!entry) return false;
    unlink(dynamicEntries, entry);
    return true;
  }

  function query(minX, minZ, maxX, maxZ, out, filter) {
    out.length = 0;
    lastCandidateCount = 0;
    validateBounds(minX, minZ, maxX, maxZ);
    const floor = filter?.floor;
    const yMin = filter?.yMin ?? -Infinity;
    const yMax = filter?.yMax ?? Infinity;
    if (!(yMin <= yMax)) throw new RangeError('Query height range must be ordered');

    const x0 = Math.floor(minX / cellSize);
    const z0 = Math.floor(minZ / cellSize);
    const x1 = Math.floor(maxX / cellSize);
    const z1 = Math.floor(maxZ / cellSize);
    if (enabled) {
      if (!oversizedEntries && fitsCellBudget(x0, z0, x1, z1, maxQueryCells)) {
        // Rebase stamps before integer precision can cause duplicate or missing hits.
        if (queryStamp === Number.MAX_SAFE_INTEGER) {
          for (let i = 0; i < entries.length; i++) entries[i].lastStamp = 0;
          queryStamp = 0;
        }
        const stamp = ++queryStamp;
        let visits = 0;
        cells: for (let x = x0; x <= x1; x++) {
          const column = columns.get(x);
          if (!column) continue;
          for (let z = z0; z <= z1; z++) {
            const bucket = column.get(z);
            if (!bucket) continue;
            visits += bucket.length;
            if (visits > maxCandidateVisits) break cells;
            for (let i = 0; i < bucket.length; i++) {
              const entry = bucket[i];
              if (entry.lastStamp === stamp) continue;
              entry.lastStamp = stamp;
              lastCandidateCount++;
              if (matches(entry, minX, minZ, maxX, maxZ, floor, yMin, yMax)) out.push(entry);
            }
          }
        }
        if (visits <= maxCandidateVisits) {
          sortByRegistration(out);
          return out;
        }
      }
      overflowCount++;
      out.length = 0;
    }

    lastCandidateCount = entries.length;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (matches(entry, minX, minZ, maxX, maxZ, floor, yMin, yMax)) out.push(entry);
    }
    sortByRegistration(out);
    return out;
  }

  return {
    registerStatic, removeOwner, upsertDynamic, removeDynamic,
    queryInto(bounds, out, filter) {
      return query(bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ, out, filter);
    },
    // Broad phase only. The caller applies its existing continuous collision test to these entries.
    querySwept(x0, z0, x1, z1, radius, out, filter) {
      if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Invalid swept radius');
      return query(Math.min(x0, x1) - radius, Math.min(z0, z1) - radius,
        Math.max(x0, x1) + radius, Math.max(z0, z1) + radius, out, filter);
    },
    get enabled() { return enabled; },
    set enabled(value) { enabled = Boolean(value); },
    get overflowCount() { return overflowCount; },
    get lastCandidateCount() { return lastCandidateCount; },
    get cellWrites() { return cellWrites; },
  };
}

function matches(entry, minX, minZ, maxX, maxZ, floor, yMin, yMax) {
  return entry.minX <= maxX && entry.maxX >= minX && entry.minZ <= maxZ && entry.maxZ >= minZ &&
    entry.yMin <= yMax && entry.yMax >= yMin && (floor === undefined || entry.floor === floor);
}
