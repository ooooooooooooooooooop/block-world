/**
 * Pure snapshot-driven HUD presenter with cadence throttling, strict dirty checking,
 * mode-based slot clearing, and a one-way intent channel (L5 app layer).
 *
 * Architectural contract:
 * - HUD consumes read-only snapshots and emits intents; it never mutates world state.
 * - Zero hardcoded HUD slots: callers register arbitrary panels/plates dynamically.
 * - Zero DOM globals, zero PointLight, zero requestAnimationFrame (headless Node safe).
 */

const DEFAULT_HIDDEN_MODES = Object.freeze(["hidden", "photography"]);

function defaultNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function stableSerialize(value, seen = new WeakSet()) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "undefined") return "undefined";
  if (type === "boolean" || type === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
    return String(value);
  }
  if (type === "string") return JSON.stringify(value);
  if (type === "bigint") return `${value.toString()}n`;
  if (type === "symbol") return String(value);
  if (type === "function") return `[Function:${value.name || "anonymous"}]`;

  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    const items = value.map((item) => stableSerialize(item, seen));
    seen.delete(value);
    return `[${items.join(",")}]`;
  }

  if (value instanceof Set) {
    const items = [...value].map((item) => stableSerialize(item, seen)).sort();
    seen.delete(value);
    return `Set(${items.join(",")})`;
  }

  if (value instanceof Map) {
    const entries = [...value.entries()]
      .map(([k, v]) => `${stableSerialize(k, seen)}=>${stableSerialize(v, seen)}`)
      .sort();
    seen.delete(value);
    return `Map(${entries.join(",")})`;
  }

  const keys = Object.keys(value).sort();
  const pairs = keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k], seen)}`);
  seen.delete(value);
  return `{${pairs.join(",")}}`;
}

function normalizeSignature(raw) {
  if (typeof raw === "string") return `s:${raw}`;
  if (typeof raw === "number") {
    if (Number.isNaN(raw)) return "n:NaN";
    return `n:${raw}`;
  }
  if (typeof raw === "boolean") return raw ? "b:1" : "b:0";
  if (raw === null) return "null";
  if (raw === undefined) return "undefined";
  return `o:${stableSerialize(raw)}`;
}

function resolveSnapshotMode(snapshot, hiddenModeSet) {
  if (!snapshot || typeof snapshot !== "object") {
    return "normal";
  }
  if (snapshot.hidden === true) return "hidden";
  if (snapshot.photography === true) return "photography";
  const candidate = snapshot.mode ?? snapshot.hudMode ?? snapshot.viewMode ?? null;
  if (typeof candidate === "string" && candidate.length > 0) {
    return candidate;
  }
  return hiddenModeSet.has("normal") ? "hidden" : "normal";
}

function clearAdapterFallback(adapter, slotId, context) {
  if (!adapter || typeof adapter !== "object") return false;
  if (typeof adapter.clear === "function") {
    adapter.clear(slotId, context);
    return true;
  }
  if (typeof adapter.setText === "function") {
    adapter.setText("");
    return true;
  }
  if ("textContent" in adapter) {
    adapter.textContent = "";
    return true;
  }
  if ("innerHTML" in adapter) {
    adapter.innerHTML = "";
    return true;
  }
  return false;
}

export function createHudPresenter({
  minIntervalMs = 500,
  adapters = {},
  formatters = {},
  hiddenModes = DEFAULT_HIDDEN_MODES,
  now = defaultNow,
  throwOnSlotError = false,
} = {}) {
  if (typeof minIntervalMs !== "number" || !Number.isFinite(minIntervalMs) || minIntervalMs < 0) {
    throw new RangeError(`minIntervalMs must be a finite number >= 0, received: ${String(minIntervalMs)}`);
  }
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }

  const frozenAdapters = Object.freeze({ ...(adapters && typeof adapters === "object" ? adapters : {}) });
  const frozenFormatters = Object.freeze({
    ...(formatters && typeof formatters === "object" ? formatters : {}),
  });
  const hiddenModeSet = new Set(
    Array.isArray(hiddenModes) && hiddenModes.length > 0 ? hiddenModes : DEFAULT_HIDDEN_MODES
  );

  const slots = new Map();
  const intentListeners = new Set();

  let disposed = false;
  let lastPresentMs = -Infinity;
  let currentMode = "normal";
  let isCurrentlyCleared = false;
  let presentCount = 0;
  let throttledCount = 0;
  let clearSweepCount = 0;
  let intentCount = 0;

  function emitIntent(intentType, payload = null) {
    if (disposed) return 0;
    if (typeof intentType !== "string" || intentType.trim().length === 0) {
      throw new TypeError("intentType must be a non-empty string");
    }

    const intent = Object.freeze({
      type: intentType,
      payload,
      timestamp: now(),
    });
    intentCount += 1;

    // Snapshot listeners so handlers unsubscribing during dispatch do not corrupt iteration.
    const listeners = [...intentListeners];
    let delivered = 0;
    for (const entry of listeners) {
      if (disposed) break;
      if (entry.type !== null && entry.type !== intentType) continue;
      entry.handler(intent);
      delivered += 1;
    }
    return delivered;
  }

  function onIntent(typeOrHandler, maybeHandler) {
    let filterType = null;
    let handler = null;

    if (typeof typeOrHandler === "function") {
      handler = typeOrHandler;
    } else if (typeof typeOrHandler === "string" && typeof maybeHandler === "function") {
      if (typeOrHandler.trim().length === 0) {
        throw new TypeError("intentType filter must be a non-empty string");
      }
      filterType = typeOrHandler;
      handler = maybeHandler;
    } else {
      throw new TypeError("onIntent expects (handler) or (intentType, handler)");
    }

    if (disposed) {
      return () => {};
    }

    const entry = { type: filterType, handler };
    intentListeners.add(entry);

    let active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      intentListeners.delete(entry);
    };
  }

  function registerSlot(id, { render, signature = null, clear = null, adapter = null, priority = 0 } = {}) {
    if (disposed) {
      throw new Error("Cannot register HUD slot on a disposed presenter");
    }
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new TypeError("Slot id must be a non-empty string");
    }
    if (slots.has(id)) {
      throw new Error(`HUD slot "${id}" is already registered`);
    }
    if (typeof render !== "function") {
      throw new TypeError(`HUD slot "${id}" requires a render function`);
    }
    if (signature !== null && typeof signature !== "function") {
      throw new TypeError(`HUD slot "${id}" signature must be a function when provided`);
    }
    if (clear !== null && typeof clear !== "function") {
      throw new TypeError(`HUD slot "${id}" clear must be a function when provided`);
    }

    const slot = {
      id,
      render,
      signature,
      clear,
      adapter,
      priority: Number.isFinite(priority) ? priority : 0,
      hasRendered: false,
      cleared: false,
      lastSignature: null,
      renderCount: 0,
      clearCount: 0,
      skipCount: 0,
    };
    slots.set(id, slot);

    return function unregister() {
      unregisterSlot(id);
    };
  }

  function unregisterSlot(id) {
    return slots.delete(id);
  }

  function hasSlot(id) {
    return slots.has(id);
  }

  function getOrderedSlots() {
    return [...slots.values()].sort((a, b) => a.priority - b.priority);
  }

  function clearAllSlots(mode, timestamp) {
    const clearedSlots = [];
    const errors = [];

    for (const slot of getOrderedSlots()) {
      if (slot.cleared) continue;
      const slotAdapter = slot.adapter ?? frozenAdapters[slot.id] ?? null;
      const ctx = Object.freeze({
        id: slot.id,
        mode,
        nowMs: timestamp,
        adapter: slotAdapter,
        adapters: frozenAdapters,
        formatters: frozenFormatters,
        emitIntent,
      });

      try {
        if (slot.clear) {
          slot.clear(ctx);
        } else {
          clearAdapterFallback(slotAdapter, slot.id, ctx);
        }
        slot.cleared = true;
        slot.hasRendered = false;
        slot.lastSignature = null;
        slot.clearCount += 1;
        clearedSlots.push(slot.id);
      } catch (err) {
        errors.push({ slotId: slot.id, error: err });
        if (throwOnSlotError) throw err;
      }
    }

    isCurrentlyCleared = true;
    if (clearedSlots.length > 0) {
      clearSweepCount += 1;
    }

    return Object.freeze({
      presented: false,
      throttled: false,
      cleared: true,
      mode,
      updatedSlots: Object.freeze([]),
      skippedSlots: Object.freeze([]),
      clearedSlots: Object.freeze(clearedSlots),
      errors: Object.freeze(errors),
    });
  }

  function present(snapshot, nowMs = now()) {
    if (disposed) {
      return Object.freeze({
        presented: false,
        throttled: false,
        cleared: false,
        disposed: true,
        mode: currentMode,
        updatedSlots: Object.freeze([]),
        skippedSlots: Object.freeze([]),
        clearedSlots: Object.freeze([]),
        errors: Object.freeze([]),
      });
    }

    const timestamp = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : now();
    const mode = resolveSnapshotMode(snapshot, hiddenModeSet);
    const modeHidden = hiddenModeSet.has(mode);
    const recoveringFromClear = isCurrentlyCleared && !modeHidden;

    currentMode = mode;

    // Entering or staying in hidden / photography mode bypasses throttle and clears idempotently.
    if (modeHidden) {
      return clearAllSlots(mode, timestamp);
    }

    // Cadence throttling (bypassed on first present or immediately after exiting hidden/photography mode).
    if (!recoveringFromClear && minIntervalMs > 0 && timestamp - lastPresentMs < minIntervalMs) {
      throttledCount += 1;
      return Object.freeze({
        presented: false,
        throttled: true,
        cleared: false,
        mode,
        updatedSlots: Object.freeze([]),
        skippedSlots: Object.freeze([...slots.keys()]),
        clearedSlots: Object.freeze([]),
        errors: Object.freeze([]),
      });
    }

    lastPresentMs = timestamp;
    isCurrentlyCleared = false;
    presentCount += 1;

    const updatedSlots = [];
    const skippedSlots = [];
    const errors = [];

    for (const slot of getOrderedSlots()) {
      const slotAdapter = slot.adapter ?? frozenAdapters[slot.id] ?? null;
      const ctx = Object.freeze({
        id: slot.id,
        mode,
        nowMs: timestamp,
        adapter: slotAdapter,
        adapters: frozenAdapters,
        formatters: frozenFormatters,
        emitIntent,
      });

      try {
        const rawSig = slot.signature ? slot.signature(snapshot, ctx) : snapshot;
        const nextSig = normalizeSignature(rawSig);

        if (slot.hasRendered && !slot.cleared && slot.lastSignature === nextSig) {
          slot.skipCount += 1;
          skippedSlots.push(slot.id);
          continue;
        }

        slot.render(snapshot, ctx);
        slot.lastSignature = nextSig;
        slot.hasRendered = true;
        slot.cleared = false;
        slot.renderCount += 1;
        updatedSlots.push(slot.id);
      } catch (err) {
        errors.push({ slotId: slot.id, error: err });
        if (throwOnSlotError) throw err;
      }
    }

    return Object.freeze({
      presented: true,
      throttled: false,
      cleared: false,
      mode,
      updatedSlots: Object.freeze(updatedSlots),
      skippedSlots: Object.freeze(skippedSlots),
      clearedSlots: Object.freeze([]),
      errors: Object.freeze(errors),
    });
  }

  function getListenerCount() {
    return intentListeners.size;
  }

  function getSnapshot() {
    const slotStats = {};
    for (const [id, slot] of slots.entries()) {
      slotStats[id] = Object.freeze({
        id: slot.id,
        priority: slot.priority,
        hasRendered: slot.hasRendered,
        cleared: slot.cleared,
        renderCount: slot.renderCount,
        clearCount: slot.clearCount,
        skipCount: slot.skipCount,
      });
    }
    return Object.freeze({
      disposed,
      mode: currentMode,
      minIntervalMs,
      lastPresentMs: Number.isFinite(lastPresentMs) ? lastPresentMs : null,
      presentCount,
      throttledCount,
      clearSweepCount,
      intentCount,
      slotCount: slots.size,
      listenerCount: intentListeners.size,
      slots: Object.freeze(slotStats),
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    intentListeners.clear();
    slots.clear();
  }

  return Object.freeze({
    registerSlot,
    unregisterSlot,
    hasSlot,
    present,
    emitIntent,
    onIntent,
    getListenerCount,
    getSnapshot,
    dispose,
  });
}
