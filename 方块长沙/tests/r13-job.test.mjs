import { settlementOffer, formatCoins } from '../src/r17-offers.mjs';
import { message } from '../src/i18n.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  DELIVERY_INTERACTION_ROUTES,
  LEGACY_DELIVERY_ROUTE_SNAPSHOTS,
  auditSpawnZeroCostCoverage,
  getDeliveryRoute,
  resolveDeliveryRouteForRun,
} from '../src/delivery-routes.mjs';
import { createDeliveryProgress, qualifyDeliveryPickup } from '../src/delivery.mjs';
import {
  advanceDelivery,
  beginDelivery,
  cancelDelivery,
  completeDelivery,
  createEconomyState,
} from '../src/economy-core.mjs';
import { quoteSharedRideFee } from '../src/economy-catalog.mjs';
import { MOVE_SPEED } from '../src/motion.mjs';
import { wuyiStart } from '../src/wuyi-bounds.mjs';
import { appBody } from './helpers/app-vm.mjs';

const WUYI_SPAWN = { x: wuyiStart.x, z: wuyiStart.z };

function extractFunction(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `Could not find ${signature} in app.mjs`);
  let parenDepth = 0;
  let bodyStart = -1;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      parenDepth--;
      if (parenDepth === 0) {
        bodyStart = src.indexOf('{', i + 1);
        break;
      }
    }
  }
  assert.ok(bodyStart >= 0, `Could not find body for ${signature}`);
  let depth = 0;
  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces for ${signature}`);
}

test('wuyi-walk-starter uses verified data/graph.json edges and completes within 40s at default auto-walk speed', () => {
  const graph = JSON.parse(readFileSync(new URL('../data/graph.json', import.meta.url), 'utf8'));
  const nodeMap = new Map(graph.nodes.map(n => [n[0], { id: n[0], x: n[1], y: n[2], z: n[3] }]));
  const edgeMap = new Map();
  for (const [a, b, len] of graph.edges) {
    edgeMap.set(`${a}-${b}`, len);
    edgeMap.set(`${b}-${a}`, len);
  }

  const route = getDeliveryRoute('wuyi-walk-starter');
  assert.ok(route);
  assert.equal(route.reward, 8);
  assert.equal(route.walkable, true);
  assert.deepEqual(route.chunkKeys, ['-3_0']);
  assert.ok(route.length >= 100 && route.length <= 250, `length out of range: ${route.length}`);

  const zones = [route.pickup, ...route.checkpoints];
  assert.equal(zones.length, 3);
  for (const zone of zones) {
    const node = nodeMap.get(zone.sourceNodeId);
    assert.ok(node, `Missing graph node ${zone.sourceNodeId}`);
    assert.ok(Math.abs(zone.x - node.x) < 1e-6);
    assert.ok(Math.abs(zone.y - node.y) < 1e-6);
    assert.ok(Math.abs(zone.z - node.z) < 1e-6);
  }

  const adj = new Map();
  for (const [a, b, len] of graph.edges) {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push([b, len]);
    adj.get(b).push([a, len]);
  }
  const shortestDist = (src, dst) => {
    const dist = new Map([[src, 0]]);
    const pq = [[0, src]];
    while (pq.length) {
      pq.sort((x, y) => x[0] - y[0]);
      const [d, u] = pq.shift();
      if (u === dst) return d;
      if (d > (dist.get(u) ?? Infinity)) continue;
      for (const [v, w] of (adj.get(u) ?? [])) {
        const nd = d + w;
        if (nd < (dist.get(v) ?? Infinity)) {
          dist.set(v, nd);
          pq.push([nd, v]);
        }
      }
    }
    return Infinity;
  };

  const leg1 = shortestDist(zones[0].sourceNodeId, zones[1].sourceNodeId);
  const leg2 = shortestDist(zones[1].sourceNodeId, zones[2].sourceNodeId);
  assert.ok(Number.isFinite(leg1) && leg1 > 0, 'pickup -> mid-street must be connected in data/graph.json');
  assert.ok(Number.isFinite(leg2) && leg2 > 0, 'mid-street -> handoff must be connected in data/graph.json');
  const exactTotal = leg1 + leg2;
  assert.ok(Math.abs(route.length - exactTotal) < 0.2, `route.length ${route.length} vs exact ${exactTotal}`);

  const spawnToPickup = Math.hypot(route.pickup.x - WUYI_SPAWN.x, route.pickup.z - WUYI_SPAWN.z);
  assert.ok(spawnToPickup <= 40, `spawnToPickup too far from real wuyiStart: ${spawnToPickup}`);
  const deliveryWalkSeconds = exactTotal / MOVE_SPEED;
  // Delivery walk time + 0.6s park + 3s interaction/margin must stay well under 40s
  assert.ok(deliveryWalkSeconds + 3.6 <= 40, `Expected <=40s delivery, got ${(deliveryWalkSeconds + 3.6).toFixed(2)}s`);

  const audit = auditSpawnZeroCostCoverage('wuyi');
  assert.equal(audit.covered, true);
  assert.equal(audit.activeRouteId, 'wuyi-walk-starter');
  assert.equal(audit.reward, 8);
  assert.ok(Math.abs(audit.pickupDistanceMeters - spawnToPickup) < 0.5);
});

test('wuyi-walk-starter enforces idempotent settlement, zero-income cancel, and legacy save compatibility', () => {
  const route = getDeliveryRoute('wuyi-walk-starter');
  const legacy = resolveDeliveryRouteForRun('wuyi-walk-starter', { anchorRevision: 'r12' });
  assert.equal(legacy, LEGACY_DELIVERY_ROUTE_SNAPSHOTS['wuyi-walk-starter:r12']);
  assert.equal(resolveDeliveryRouteForRun('wuyi-walk-starter', { routeVersion: 1 }), route);

  // Cancel yields zero income
  const ledger = { getRoute: id => getDeliveryRoute(id) };
  let state = createEconomyState();
  const beganCancel = beginDelivery(state, { operationId: 'run-cancel-1', routeId: route.routeId }, ledger);
  assert.ok(beganCancel.ok);
  const cancelled = cancelDelivery(beganCancel.snapshot, { runId: 'run-cancel-1' });
  assert.ok(cancelled.ok);
  assert.equal(cancelled.snapshot.balance, 0);
  assert.equal(cancelled.snapshot.delivery.status, 'cancelled');

  // Reload mid-run and complete once (duplicate rejected)
  const began = beginDelivery(cancelled.snapshot, { operationId: 'run-reload-1', routeId: route.routeId }, ledger);
  assert.ok(began.ok);
  const progress1 = createDeliveryProgress(route, began.snapshot.delivery);
  const walkSeg = (prog, from, to, steps) => {
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      prog.sample({
        x: from.x + (to.x - from.x) * k,
        y: from.y + (to.y - from.y) * k,
        z: from.z + (to.z - from.z) * k,
        mobility: { mode: 'walk', speed: MOVE_SPEED, stopReason: null, distanceRidden: 0 },
      }, 100, 'foot');
    }
  };
  walkSeg(progress1, route.pickup, route.checkpoints[0], 120);
  const midInput = progress1.getAdvanceInput();
  assert.equal(midInput?.checkpointId, 'mid-street');
  const afterMid = advanceDelivery(began.snapshot, midInput, {
    ...ledger,
    verifyCheckpoint: progress1.verifyCheckpoint,
  });
  assert.ok(afterMid.ok);

  // Simulate save/reload with persisted snapshot after mid-street
  const reloadedSnapshot = structuredClone(afterMid.snapshot);
  const progress2 = createDeliveryProgress(route, reloadedSnapshot.delivery);
  assert.ok(progress2);
  walkSeg(progress2, route.checkpoints[0], route.checkpoints[1], 240);
  const endInput = progress2.getAdvanceInput();
  assert.equal(endInput?.checkpointId, 'handoff');
  const afterEnd = advanceDelivery(reloadedSnapshot, endInput, {
    ...ledger,
    verifyCheckpoint: progress2.verifyCheckpoint,
  });
  assert.ok(afterEnd.ok);
  assert.ok(progress2.acknowledge(afterEnd.snapshot.delivery));

  for (let i = 0; i < 6; i++) {
    progress2.sample({
      x: route.checkpoints[1].x,
      y: route.checkpoints[1].y,
      z: route.checkpoints[1].z,
      mobility: { mode: 'walk', speed: 0, stopReason: null, distanceRidden: 0 },
    }, 100, 'foot');
  }
  const completeInput = progress2.getCompleteInput();
  assert.ok(completeInput);
  const paid = completeDelivery(afterEnd.snapshot, completeInput, {
    ...ledger,
    canComplete: progress2.canComplete,
  });
  assert.ok(paid.ok);
  assert.equal(paid.snapshot.balance, 8);
  const dup = completeDelivery(paid.snapshot, completeInput, {
    ...ledger,
    canComplete: progress2.canComplete,
  });
  assert.equal(dup.ok, false);
  assert.equal(paid.snapshot.balance, 8);
});

test('toast enforces absolute 4400ms deadline without same-text renewal and clears both toastEl and hudMotion', () => {
  const src = appBody();
  const expireSrc = extractFunction(src, 'function expireToastIfDue(');
  const toastSrc = extractFunction(src, 'function toast(');
  const clearSrc = extractFunction(src, 'function clearToast(');

  let now = 1000;
  let scheduled = [];
  const classes = new Set();
  const toastEl = {
    textContent: '',
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c),
    },
  };
  const announced = [];
  const dismissed = [];
  let hudToasts = [];
  const hudMotion = {
    pushToast: item => {
      const entry = { id: 'ht-1', ...item };
      hudToasts.push(entry);
      return entry;
    },
    getToasts: () => [...hudToasts],
    dismissToast: id => {
      dismissed.push(id);
      hudToasts = hudToasts.filter(t => t.id !== id);
    },
  };

  let useToastEl = true;
  const ctx = runInNewContext(
    `
    const TOAST_MAX_TTL_MS = 4400;
    let toastEpoch = 0, toastTimer = null, toastText = '', toastExpiresAt = 0, activeHudToastId = null;
    ${expireSrc}
    ${toastSrc}
    ${clearSrc}
    ({ toast, clearToast, expireToastIfDue, state: () => ({ toastText, toastExpiresAt, activeHudToastId }) });
    `,
    {
      t: s => String(s ?? ''),
      isModalOrShopOpen: () => false,
      monotonicNowMs: () => now,
      $: id => (id === 'toast' && useToastEl ? toastEl : null),
      setTimeout: (fn, ms) => {
        const handle = { fn, at: now + ms, cleared: false };
        scheduled.push(handle);
        return handle;
      },
      clearTimeout: h => { if (h) h.cleared = true; },
      ensureHudMotionAndA11y: () => {},
      silenceToastAria: () => {},
      silenceHudToastNode: () => {},
      liveAnnouncer: { announce: (txt, opts) => announced.push({ txt, opts }) },
      hudMotion,
    },
  );

  // Initial toast sets deadline at 1000 + 4400 = 5400
  ctx.toast('已接单');
  assert.equal(toastEl.textContent, '已接单');
  assert.equal(classes.has('show'), true);
  assert.equal(ctx.state().toastExpiresAt, 5400);
  assert.equal(announced.length, 1);

  // Repeating identical text at t=4000 must NOT extend deadline beyond 5400
  now = 4000;
  ctx.toast('已接单');
  assert.equal(ctx.state().toastExpiresAt, 5400);
  assert.equal(announced.length, 1);

  // Reaching absolute deadline clears text & .show
  now = 5400;
  ctx.expireToastIfDue();
  assert.equal(toastEl.textContent, '');
  assert.equal(classes.has('show'), false);
  assert.equal(ctx.state().toastExpiresAt, 0);

  // Fallback hudMotion path also clears cleanly on clearToast
  useToastEl = false;
  now = 6000;
  ctx.toast('备用通知', { durationMs: 99999 });
  assert.equal(ctx.state().toastExpiresAt, 10400, 'TTL must be capped at 4400ms');
  assert.equal(hudToasts.length, 1);
  ctx.clearToast();
  assert.equal(hudToasts.length, 0);
  assert.ok(dismissed.includes('ht-1'));
});

test('formatDeliverySettlementNotice reports balance and 1:1 affordable catalog items without free vouchers', () => {
  const src = appBody();
  const fnSrc = extractFunction(src, 'function formatDeliverySettlementNotice(');
  const format = runInNewContext(`${fnSrc}; formatDeliverySettlementNotice;`, {
    settlementOffer, formatCoins, quoteSharedRideFee,
    economyPricingContext: () => ({ hour: 12, weather: 'clear' }),
    message, t: s => s,
    localizedText: ({ zh }) => zh,
  });

  const msg8 = format(8, 8);
  assert.match(msg8, /\+8 长沙币/);
  assert.match(msg8, /余额 8 长沙币/);
  assert.match(msg8, /共享单车（2 长沙币起）/);
  assert.doesNotMatch(msg8, /免费|赠送|白给|券/);

  const msg15 = format(8, 15);
  assert.match(msg15, /余额 15 长沙币/);
  assert.match(msg15, /快口饵（10 长沙币）/);
});

test('renderMapWorkOrders populates #r13-work-orders only in work filter and degrades safely when absent', () => {
  const src = appBody();
  const fnSrc = extractFunction(src, 'function renderMapWorkOrders(');

  const actions = [];
  let closed = 0;
  let mapCategoryFilter = 'work';
  const makeNode = tag => {
    const node = {
      tag,
      hidden: false,
      className: '',
      textContent: '',
      innerHTML: '',
      dataset: {},
      children: [],
      onclick: null,
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = [...items]; },
    };
    return node;
  };
  let host = makeNode('div');

  const route = getDeliveryRoute('wuyi-walk-starter');
  const render = runInNewContext(`${fnSrc}; renderMapWorkOrders;`, {
    planningPoi: null, appendDeliveryDetails() {},
    $: id => (id === 'r13-work-orders' ? host : null),
    get mapCategoryFilter() { return mapCategoryFilter; },
    deliveryHudState: () => ({
      run: null,
      offers: [{ ...route, quotedReward: 8, pickupDistance: 0, canPickup: true, pickupState: 'ready' }],
    }),
    world: { getTravelState: () => route.pickup },
    economyPricingContext: () => ({ hour: 12, weather: 'clear' }),
    DELIVERY_INTERACTION_ROUTES, resolveDeliveryRouteForRun, formatCoins,
    _deliveryMod: { qualifyDeliveryPickup },
    quoteDeliveryRoute: r => ({ reward: r.reward }),
    getDeliveryRoute,
    document: { createElement: makeNode },
    localizedText: ({ zh }) => zh,
    t: s => s,
    escapeHtml: s => String(s),
    closePanels: () => { closed++; },
    deliveryAction: (a, v) => actions.push([a, v]),
  });

  render();
  assert.equal(host.hidden, false);
  assert.equal(host.children.length, 2); // heading + 1 offer row
  const btn = host.children[1].children[1];
  assert.equal(btn.textContent, '立即接单');
  assert.match(host.children[1].children[0].innerHTML, /8 长沙币/);
  btn.onclick();
  assert.equal(closed, 1);
  assert.deepEqual(actions, [['begin', 'wuyi-walk-starter']]);

  // Non-work filter hides container
  mapCategoryFilter = 'food';
  render();
  assert.equal(host.hidden, true);
  assert.equal(host.children.length, 0);

  // Null-safe when container does not exist
  host = null;
  mapCategoryFilter = 'work';
  assert.doesNotThrow(() => render());
});

test('desktop key hint #r13-keys shows non-intrusive keys, hides on first input or 6s, and stays off on mobile', () => {
  const src = appBody();
  const hideSrc = extractFunction(src, 'function hideDesktopKeyHint(');
  const showSrc = extractFunction(src, 'function showDesktopKeyHint(');

  const el = { hidden: true, textContent: '' };
  const listeners = new Map();
  let timerFn = null;
  let timerMs = null;
  let mobile = false;

  const api = runInNewContext(
    `
    let keyHintTimer = null, keyHintCleanup = null;
    ${hideSrc}
    ${showSrc}
    ({ showDesktopKeyHint, hideDesktopKeyHint });
    `,
    {
      syncDesktopKeyHintLayout: () => {},
      get isMobileDevice() { return mobile; },
      $: id => (id === 'r13-keys' ? el : null),
      localizedText: ({ zh }) => zh,
      setTimeout: (fn, ms) => { timerFn = fn; timerMs = ms; return 1; },
      clearTimeout: () => { timerFn = null; },
      window: {
        addEventListener: (type, fn) => listeners.set(type, fn),
        removeEventListener: (type) => listeners.delete(type),
      },
    },
  );

  api.showDesktopKeyHint();
  assert.equal(el.hidden, false);
  assert.match(el.textContent, /WASD.*Shift.*空格.*E.*U.*Esc/);
  assert.equal(timerMs, 6000);

  // First user input dismisses immediately
  listeners.get('keydown')?.();
  assert.equal(el.hidden, true);
  assert.equal(el.textContent, '');

  // 6s timer also dismisses
  api.showDesktopKeyHint();
  assert.equal(el.hidden, false);
  timerFn?.();
  assert.equal(el.hidden, true);

  // Mobile never shows desktop key hint
  mobile = true;
  api.showDesktopKeyHint();
  assert.equal(el.hidden, true);
});

test('app.mjs source wires Esc hierarchy, unconsumed E feedback, and enterWorld cold-start phase breakdown', () => {
  const src = appBody();
  // Idle Esc preserves exploration. Help remains a separate action.
  assert.match(src, /if\(typeof document!=='undefined'&&document\.pointerLockElement\)/);
  const back = src.split("if(action==='back'){").at(-1).split('if(!session.started)return;')[0];
  assert.ok(back.includes('if(session.panel){dismissPanel();return;}'));
  assert.doesNotMatch(back, /help-panel/);
  assert.match(src, /help:'help'/);
  // E key unconsumed fallback never stays silent
  assert.match(src, /describeNearestInteractableHint\(/);
  assert.match(src, /附近暂无可互动对象。/);
  // Cold-start phase markers & deferred peripheral work
  for (const phase of ['enter-settle', 'enter-assets', 'enter-restore', 'enter-first-responsive-frame']) {
    assert.ok(src.includes(phase), `Missing cold-start phase marker: ${phase}`);
  }
  assert.match(src, /scheduleDeferredEnterWork\(/);
  assert.match(src, /if\(collisionReady&&inputReady\)\{\s*\$\('loading'\)\.hidden=true;/);
});
