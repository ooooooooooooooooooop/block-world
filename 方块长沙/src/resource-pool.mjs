import { createResourceRegistry } from './frame-metrics.mjs';

export function createResourcePool({ maxPoolBytes = 64 * 1024 * 1024, resourceRegistry = createResourceRegistry() } = {}) {
  if (!(maxPoolBytes >= 0)) throw new RangeError('Invalid resource pool budget');
  const entries = new Map();
  const resources = new Set();
  const cold = new Set();
  const pending = new Set();
  let coldBytes = 0;
  let pendingBytes = 0;
  let disposingAll = false;

  function reassign(entry, owner) {
    if (entry.registryOwner === owner) return;
    resourceRegistry.unregisterResource(entry.kind, entry.id);
    resourceRegistry.registerResource(entry.kind, entry.id, { owner, bytes: entry.bytes });
    entry.registryOwner = owner;
  }

  function removeFromQueue(entry) {
    if (cold.delete(entry)) coldBytes -= entry.bytes;
    if (pending.delete(entry)) pendingBytes -= entry.bytes;
  }

  function acquire(kind, signature, factory, { bytes, owner, worldShared } = {}) {
    if (disposingAll) throw new Error('Resource pool is disposing');
    if (typeof kind !== 'string' || typeof signature !== 'string' || owner == null ||
        owner === 'pool' || (bytes !== undefined && (!Number.isFinite(bytes) || bytes < 0))) {
      throw new TypeError('Invalid resource acquisition');
    }
    const key = JSON.stringify([kind, signature]);
    let entry = entries.get(key);
    if (entry) {
      if (entry.creating || entry.disposing || entry.disposeFailed) {
        throw new Error('Resource creation or disposal is incomplete');
      }
      if ((bytes !== undefined && bytes !== entry.bytes) ||
          (worldShared !== undefined && worldShared !== entry.worldShared)) {
        throw new Error('Conflicting metadata for resource signature');
      }
      if (!entry.owners.size && !entry.worldShared) reassign(entry, owner);
      removeFromQueue(entry);
    } else {
      entry = { key, kind, id: Symbol(signature), bytes: bytes ?? 0, worldShared: worldShared ?? false,
        owners: new Map(), registryOwner: worldShared ? 'worldShared' : owner, creating: true };
      entries.set(key, entry);
      try {
        const resource = factory();
        if (typeof resource?.dispose !== 'function' || resources.has(resource)) {
          throw new TypeError('Factory must return a disposable resource unique to its signature');
        }
        try {
          resourceRegistry.registerResource(kind, entry.id, { owner: entry.registryOwner, bytes: entry.bytes });
        } catch (error) {
          resource.dispose();
          throw error;
        }
        entry.resource = resource;
        entry.creating = false;
        resources.add(resource);
      } catch (error) {
        entries.delete(key);
        throw error;
      }
    }
    entry.owners.set(owner, (entry.owners.get(owner) ?? 0) + 1);
    return entry.resource;
  }

  function release(kind, signature, { owner } = {}) {
    const entry = entries.get(JSON.stringify([kind, signature]));
    const refs = entry?.owners.get(owner);
    if (!refs) return false;
    if (refs > 1) entry.owners.set(owner, refs - 1);
    else entry.owners.delete(owner);
    if (entry.owners.size) {
      if (!entry.worldShared && !entry.owners.has(entry.registryOwner)) reassign(entry, entry.owners.keys().next().value);
    } else if (!entry.worldShared) {
      // Pending entries still consume physical memory until drained. Their audit
      // owner remains pool so that bytes above the settled limit stay visible.
      reassign(entry, 'pool');
      cold.add(entry);
      coldBytes += entry.bytes;
      while (coldBytes > maxPoolBytes) {
        const oldest = cold.values().next().value;
        cold.delete(oldest);
        coldBytes -= oldest.bytes;
        pending.add(oldest);
        pendingBytes += oldest.bytes;
      }
    }
    return true;
  }

  function disposeEntry(entry) {
    if (entry.disposing) throw new Error('Recursive resource disposal');
    entry.disposing = true;
    try {
      entry.resource.dispose();
    } finally {
      entry.disposing = false;
    }
    removeFromQueue(entry);
    entries.delete(entry.key);
    resources.delete(entry.resource);
    resourceRegistry.unregisterResource(entry.kind, entry.id);
  }

  function disposeTracked(entry) {
    try {
      disposeEntry(entry);
    } catch (error) {
      entry.disposeFailed = true;
      reassign(entry, 'resourcePoolDisposalFailure');
      throw error;
    }
  }

  function drainEvictions(maxCount = Infinity) {
    if (maxCount !== Infinity && (!Number.isInteger(maxCount) || maxCount < 0)) {
      throw new RangeError('Invalid eviction budget');
    }
    let disposed = 0;
    while (disposed < maxCount && (pending.size || cold.size)) {
      disposeTracked((pending.size ? pending : cold).values().next().value);
      disposed++;
    }
    return disposed;
  }

  function disposeAll() {
    if (disposingAll || [...entries.values()].some(entry => entry.creating || entry.disposing)) {
      throw new Error('Cannot dispose resource pool during creation or disposal');
    }
    const errors = [];
    disposingAll = true;
    try {
      for (const entry of entries.values()) {
        try {
          disposeTracked(entry);
        } catch (error) {
          errors.push(error);
        }
      }
    } finally {
      disposingAll = false;
    }
    if (errors.length) throw new AggregateError(errors, 'Resource disposal failed');
  }

  return {
    acquire, release, drainEvictions, disposeAll, resourceRegistry,
    getStats: () => ({ coldBytes, pendingBytes, coldCount: cold.size, pendingCount: pending.size }),
  };
}
