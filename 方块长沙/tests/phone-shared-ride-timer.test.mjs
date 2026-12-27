import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as mobilitySheetUi from '../src/mobility-sheet-ui.mjs';

const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
function part(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}

function fixture() {
  const timers = new Map(), nodes = [], noop = () => {};
  let now = 10000, close, seq = 0;
  function createElement() {
    const el = { dataset: {}, append: noop, setAttribute: noop, isConnected: true };
    nodes.push(el);
    return el;
  }
  const shell = { open: true, removeAttribute: noop };
  const phoneEconomy = { sharedRide: { kind: 'shared-bike', rideId: 'bike-1', startedAt: now } };
  const open = runInNewContext([
    part('let sharedTransition,sharedEndAt,sharedRideMeterTimer', 'let fishingLoadout'),
    part("listen(shell,'close',()=>{", "listen(window,'resize'"),
    "()=>{const appId='shared-ride';",
    part("if(appId==='shared-ride'){", "if(appId==='taxi'){"), '}',
  ].join('\n'), {
    shell, phoneEconomy, mobilitySheetUi, buildSharedRideSheet: mobilitySheetUi.buildSharedRideSheet,
    document: { createElement }, content: { replaceChildren: noop }, t: x => x,
    Date: { now: () => now }, scooterSession: null, route: null, nearVehicleShop: () => false,
    world: { getSharedRideCandidate: noop, getNearestVehicle: noop, getState: () => ({ mobility: { mode: 'bike' } }) },
    setInterval(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
    clearInterval: id => timers.delete(id),
    listen(el, type, fn) { assert.equal(type, 'close'); close = fn; },
    dismissDeliveryCompletedBanner: noop, overlays: null, syncModalOverlay: noop,
    phoneOS: { collapse: noop, setUnfolded: noop, goHome: noop }, explorationVisible: () => false,
  });
  return {
    timers, phoneEconomy, open() { shell.open = true; open(); },
    close() { shell.open = false; close(); },
    tick() { for (const { fn, ms } of timers.values()) { assert.equal(ms, 1000); now += ms; fn(); } },
    elapsed: () => nodes.find(el => el.dataset.rideDuration)?.textContent,
  };
}

test('有效租车的真实表计每秒更新，换单后旧计时器停止', () => {
  const h = fixture();
  h.open();
  assert.match(h.elapsed(), /00:00/);
  h.tick();
  assert.match(h.elapsed(), /00:01/);
  h.phoneEconomy.sharedRide.rideId = 'bike-2';
  h.tick();
  assert.equal(h.timers.size, 0);
});

test('扫车直接关机后计时器归零，重开不叠加', () => {
  const h = fixture();
  for (let i = 0; i < 3; i++) {
    h.open();
    assert.equal(h.timers.size, 1);
    h.close();
    assert.equal(h.timers.size, 0);
  }
});
