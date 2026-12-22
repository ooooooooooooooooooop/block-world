import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSharedRideSheet } from '../src/mobility-sheet-ui.mjs';
import { findNearestSharedDock } from '../src/shared-dock-locator.mjs';
import { getLocale, setLocale } from '../src/i18n.mjs';

function createInteractiveDocument() {
  const doc = {
    activeElement: null,
    body: { tagName: 'BODY' },
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };

  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      isConnected: true,
      focusCalls: 0,
      textContent: '',
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      hasAttribute(name) {
        return this.attributes.has(name);
      },
      focus() {
        this.focusCalls += 1;
        doc.activeElement = this;
      },
      append(...items) {
        for (const item of items) this.children.push(item);
      },
      appendChild(item) {
        this.children.push(item);
        return item;
      },
      replaceChildren(...items) {
        for (const old of this.children) {
          markConnected(old, false);
          if (doc.activeElement && containsNode(old, doc.activeElement)) {
            doc.activeElement = doc.body;
          }
        }
        this.children = [];
        for (const item of items) {
          markConnected(item, true);
          this.children.push(item);
        }
      },
      queryAll(predicate) {
        const out = [];
        const walk = cur => {
          if (predicate(cur)) out.push(cur);
          for (const child of cur.children ?? []) walk(child);
        };
        walk(this);
        return out;
      },
    };
    return node;
  }

  function markConnected(node, connected) {
    if (!node || typeof node !== 'object') return;
    node.isConnected = connected;
    for (const child of node.children ?? []) markConnected(child, connected);
  }

  function containsNode(root, target) {
    if (root === target) return true;
    for (const child of root?.children ?? []) {
      if (containsNode(child, target)) return true;
    }
    return false;
  }

  return doc;
}

function getStatusNode(sheet) {
  const nodes = sheet.queryAll(n => n.getAttribute('role') === 'status');
  assert.equal(nodes.length, 1, 'sheet must contain exactly one stable role="status" node');
  return nodes[0];
}

test('synchronous DOM replacement reports repeatable refresh feedback, keeps focus, and clears on close/reopen', () => {
  const doc = createInteractiveDocument();
  const container = doc.createElement('div');
  let currentProps = {
    candidate: {
      nearestVehicle: {
        id: 'wuyi-dock',
        label: '共享电单车',
        source: 'catalog',
        direction: '东北',
        relativeDirection: '右前方',
        distance: 152,
        vehicleKind: 'shared-ebike',
        rateText: '12 长沙币/小时',
      },
    },
    loaded: true,
    t: s => s,
  };

  let sheet = null;
  const render = () => {
    sheet = buildSharedRideSheet(doc, {
      ...currentProps,
      onRefresh: () => {
        render();
      },
    });
    container.replaceChildren(sheet);
  };

  // Initial open: must not falsely report refreshed
  render();
  const initialStatus = getStatusNode(sheet);
  assert.equal(initialStatus.getAttribute('aria-live'), 'polite');
  assert.equal(initialStatus.textContent, '');
  assert.equal(initialStatus.dataset.refreshState, 'idle');

  // 1st click with unchanged 152m catalog dock
  const btn1 = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  btn1.focus();
  assert.equal(doc.activeElement, btn1);
  btn1.onclick();

  const status1 = getStatusNode(sheet);
  assert.strictEqual(initialStatus, status1, 'role="status" node must preserve DOM identity across refresh');
  const btn2 = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  assert.notEqual(btn2, btn1, 'DOM replacement produces a fresh button');
  assert.equal(doc.activeElement, btn2, 'focus must be preserved on the new refresh button');
  assert.equal(status1.dataset.refreshKind, 'catalog');
  assert.equal(status1.dataset.refreshSeq, '1');
  assert.match(status1.textContent, /已刷新.*152 米外.*3 米内/);
  assert.doesNotMatch(status1.textContent, /联网|云端|已加载车辆|尚未加载|未加载|待加载/);

  // 2nd & 3rd consecutive clicks with unchanged result: text updates repeatably, only latest status exists
  const textBefore2 = status1.textContent;
  btn2.onclick();
  const status2 = getStatusNode(sheet);
  assert.strictEqual(status1, status2, 'role="status" node identity must remain stable on 2nd refresh');
  assert.equal(status2.dataset.refreshSeq, '2');
  assert.match(status2.textContent, /已刷新（第 2 次）.*152 米外/);
  assert.notEqual(status2.textContent, textBefore2);

  const btn3 = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  assert.equal(doc.activeElement, btn3);
  btn3.onclick();
  const status3 = getStatusNode(sheet);
  assert.strictEqual(status2, status3, 'role="status" node identity must remain stable on 3rd refresh');
  assert.equal(status3.dataset.refreshSeq, '3');
  assert.match(status3.textContent, /已刷新（第 3 次）.*152 米外/);

  // Close sheet and reopen (plain render without clicking refresh): old state must clear
  container.replaceChildren();
  render();
  const reopenedStatus = getStatusNode(sheet);
  assert.notStrictEqual(reopenedStatus, status3, 'closing and reopening creates a fresh clean status node');
  assert.equal(reopenedStatus.textContent, '');
  assert.equal(reopenedStatus.dataset.refreshState, 'idle');
  assert.equal(reopenedStatus.dataset.refreshSeq, '0');

  // Refresh again after reopen starts cleanly at seq 1 and keeps stable identity
  const btnAfterReopen = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  btnAfterReopen.focus();
  btnAfterReopen.onclick();
  const statusAfterReopen = getStatusNode(sheet);
  assert.strictEqual(reopenedStatus, statusAfterReopen, 'role="status" identity must stay stable across refresh after reopen');
  assert.equal(statusAfterReopen.dataset.refreshSeq, '1');
  assert.doesNotMatch(statusAfterReopen.textContent, /第 4 次/);
});

test('transitions from catalog -> active-far (>3m) -> ready (<=3m) use fresh measured distance and source', () => {
  const doc = createInteractiveDocument();
  const container = doc.createElement('div');
  const states = [
    {
      candidate: {
        nearestVehicle: { id: 'wuyi-dock', label: '共享电单车', source: 'catalog', direction: '东北', distance: 152 },
      },
      loaded: true,
    },
    {
      candidate: {
        nearestVehicle: { id: 'wuyi-dock', label: '共享电单车', source: 'active', direction: '北', distance: 4 },
      },
      loaded: true,
    },
    {
      candidate: {
        id: 'wuyi-dock',
        vehicleKind: 'scooter',
        label: '共享电单车',
        distance: 2.6,
        shared: true,
      },
      balance: 20,
      loaded: true,
    },
  ];
  let idx = 0;
  let sheet = null;
  const render = () => {
    sheet = buildSharedRideSheet(doc, {
      ...states[idx],
      t: s => s,
      onRide: () => {},
      onRefresh: () => {
        idx = Math.min(idx + 1, states.length - 1);
        render();
      },
    });
    container.replaceChildren(sheet);
  };

  render();
  const statusBefore = getStatusNode(sheet);
  // Step 1: catalog 152m -> active 4m (>3m boundary, still not scannable)
  const refreshBtn1 = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  refreshBtn1.focus();
  refreshBtn1.onclick();
  const statusActiveFar = getStatusNode(sheet);
  assert.strictEqual(statusBefore, statusActiveFar);
  assert.equal(sheet.dataset.mode, 'out-of-range');
  assert.equal(statusActiveFar.dataset.refreshKind, 'active-far');
  assert.match(statusActiveFar.textContent, /停放车辆.*4 米外.*3 米内/);
  assert.doesNotMatch(statusActiveFar.textContent, /已加载车辆/);
  const refreshBtn2 = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  assert.equal(doc.activeElement, refreshBtn2);

  // Step 2: active 4m -> ready 2.6m (<=3m boundary, scannable)
  refreshBtn2.onclick();
  const statusReady = getStatusNode(sheet);
  assert.strictEqual(statusActiveFar, statusReady);
  assert.equal(sheet.dataset.mode, 'ready');
  assert.equal(statusReady.dataset.refreshKind, 'ready');
  assert.match(statusReady.textContent, /可扫码范围内.*3 米|可扫码范围内（约 3 米）/);
  const rideBtn = sheet.queryAll(n => n.dataset.mobilityAction === 'ride')[0];
  assert.ok(rideBtn && rideBtn.disabled === false);
  assert.equal(doc.activeElement, rideBtn, 'focus moves to Scan & Ride button when vehicle enters 3m range');
});

test('covers empty, unloaded, error (sync & async), zero-balance note, external refreshSeq, and bilingual English', async () => {
  const doc = createInteractiveDocument();
  const container = doc.createElement('div');

  // 1. Empty state with 0 balance
  let sheet = null;
  const renderEmpty = () => {
    sheet = buildSharedRideSheet(doc, {
      candidate: null,
      loaded: true,
      balance: 0,
      t: s => s,
      onRefresh: () => renderEmpty(),
    });
    container.replaceChildren(sheet);
  };
  renderEmpty();
  sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0].onclick();
  const emptyStatus = getStatusNode(sheet);
  assert.equal(emptyStatus.dataset.refreshKind, 'empty');
  assert.match(emptyStatus.textContent, /未发现停放点或可用车辆/);
  assert.match(emptyStatus.textContent, /0 长沙币/);

  // 2. Unloaded state
  const renderUnloaded = () => {
    sheet = buildSharedRideSheet(doc, {
      candidate: null,
      loaded: false,
      t: s => s,
      onRefresh: () => renderUnloaded(),
    });
    container.replaceChildren(sheet);
  };
  renderUnloaded();
  sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0].onclick();
  const unloadedStatus = getStatusNode(sheet);
  assert.equal(unloadedStatus.dataset.refreshKind, 'unloaded');
  assert.match(unloadedStatus.textContent, /街区信息正在准备中/);

  // 3. Synchronous error in onRefresh
  sheet = buildSharedRideSheet(doc, {
    candidate: null,
    loaded: true,
    t: s => s,
    onRefresh: () => {
      throw new Error('sensor unavailable');
    },
  });
  container.replaceChildren(sheet);
  const errBtn = sheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0];
  errBtn.focus();
  errBtn.onclick();
  const syncErrStatus = getStatusNode(sheet);
  assert.equal(syncErrStatus.dataset.refreshKind, 'error');
  assert.match(syncErrStatus.textContent, /刷新失败/);
  assert.equal(doc.activeElement, errBtn);

  // 4. Async rejection after close must not mutate detached sheet
  let rejectPending;
  sheet = buildSharedRideSheet(doc, {
    candidate: null,
    loaded: true,
    t: s => s,
    onRefresh: () => new Promise((_res, rej) => { rejectPending = rej; }),
  });
  container.replaceChildren(sheet);
  const detachedSheet = sheet;
  detachedSheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0].onclick();
  container.replaceChildren(); // close sheet before rejection settles
  rejectPending(new Error('late failure'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(getStatusNode(detachedSheet).textContent, '', 'detached sheet must not be mutated after close');

  // 5. Optional WP1 refreshSeq compatibility
  const seqSheet = buildSharedRideSheet(doc, {
    candidate: {
      nearestVehicle: { id: 'wuyi-dock', label: '共享电单车', source: 'catalog', distance: 152 },
    },
    refreshSeq: 2,
    t: s => s,
    onRefresh: () => {},
  });
  const seqStatus = getStatusNode(seqSheet);
  assert.equal(seqStatus.dataset.refreshSeq, '2');
  assert.equal(seqStatus.dataset.refreshKind, 'catalog');
  assert.match(seqStatus.textContent, /已刷新（第 2 次）.*152 米外/);

  // 6. Bilingual English output
  const prevLang = getLocale();
  try {
    setLocale('en');
    const enDoc = createInteractiveDocument();
    const enContainer = enDoc.createElement('div');
    let enSheet = null;
    const renderEn = () => {
      enSheet = buildSharedRideSheet(enDoc, {
        candidate: {
          nearestVehicle: { id: 'wuyi-dock', label: 'Shared E-bike', source: 'catalog', direction: 'NE', distance: 152 },
        },
        loaded: true,
        onRefresh: () => renderEn(),
      });
      enContainer.replaceChildren(enSheet);
    };
    renderEn();
    enSheet.queryAll(n => n.dataset.mobilityAction === 'refresh')[0].onclick();
    const enStatus = getStatusNode(enSheet);
    assert.equal(enStatus.dataset.refreshKind, 'catalog');
    assert.match(enStatus.textContent, /Refreshed · Nearest dock is still 152 m away; walk within 3 m to check bikes and scan\./);
  } finally {
    setLocale(prevLang);
  }
});

test('152m catalog dock audit: verifies Wuyi spawn chunk (-3_0) vs wuyi-dock chunk (-3_-1) and top-5 candidates', () => {
  const manifest = JSON.parse(readFileSync('data/world-manifest.json', 'utf8'));
  const streetLife = JSON.parse(readFileSync('data/street-life.json', 'utf8'));
  const chunkSize = manifest.chunkSize;
  const spawn = manifest.start;
  const chunkOf = p => `${Math.floor(p.x / chunkSize)}_${Math.floor(p.z / chunkSize)}`;

  assert.equal(chunkSize, 1024);
  assert.equal(chunkOf(spawn), '-3_0');

  const catalogDocks = streetLife.spots.filter(s => s.kind === 'scooter-dock');
  const rankedFromSpawn = catalogDocks
    .map(d => ({
      id: d.id,
      chunk: chunkOf(d),
      distance: Math.hypot(d.x - spawn.x, d.z - spawn.z),
    }))
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));

  assert.deepEqual(
    rankedFromSpawn.slice(0, 5).map(d => d.id),
    ['wuyi-dock', 'taiping-dock', 'jiefang-dock', 'fujia-dock', 'xiangjiang-promenade-dock']
  );
  assert.equal(rankedFromSpawn[0].chunk, '-3_-1', 'wuyi-dock sits across z=0 in adjacent chunk -3_-1');
  assert.ok(rankedFromSpawn[0].distance > 190 && rankedFromSpawn[0].distance < 200);

  // Player walks ~44m NNE from spawn, still inside chunk -3_0 while -3_-1 is not yet mounted
  const movedInSpawnChunk = { x: -2840, z: 87 };
  assert.equal(chunkOf(movedInSpawnChunk), '-3_0');
  const sameChunkActive = catalogDocks.filter(d => chunkOf(d) === '-3_0'); // only jiefang-dock (~495m away)
  assert.deepEqual(sameChunkActive.map(d => d.id), ['jiefang-dock']);

  const beforeNeighborMount = findNearestSharedDock({
    from: movedInSpawnChunk,
    activeDocks: sameChunkActive,
    catalogDocks,
    maxRadius: Infinity,
  });
  assert.equal(beforeNeighborMount.id, 'wuyi-dock');
  assert.equal(beforeNeighborMount.source, 'catalog');
  assert.equal(Math.round(beforeNeighborMount.distance), 152);

  // Once chunk -3_-1 mounts wuyi-dock into activeDocks, same-id dedup promotes it to active
  const afterNeighborMount = findNearestSharedDock({
    from: movedInSpawnChunk,
    activeDocks: [...sameChunkActive, catalogDocks.find(d => d.id === 'wuyi-dock')],
    catalogDocks,
    maxRadius: Infinity,
  });
  assert.equal(afterNeighborMount.id, 'wuyi-dock');
  assert.equal(afterNeighborMount.source, 'active');
  assert.equal(Math.round(afterNeighborMount.distance), 152);
});
