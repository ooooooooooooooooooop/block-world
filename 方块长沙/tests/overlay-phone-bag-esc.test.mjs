import test from 'node:test';
import assert from 'node:assert/strict';
import { createOverlayManager } from '../src/overlay-manager.mjs';
import { createPlaySession } from '../src/play-session.mjs';

function createHarness() {
  const winListeners = new Map();
  const win = {
    document: null,
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push({ fn, capture: Boolean(opts?.capture ?? opts) });
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(type, list.filter(entry => entry.fn !== fn));
    },
    dispatchKey(key, code = key) {
      const ev = {
        key,
        code,
        defaultPrevented: false,
        repeat: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { this._stopped = true; },
      };
      for (const entry of [...(winListeners.get('keydown') ?? [])]) {
        if (ev._stopped) break;
        entry.fn(ev);
      }
      return ev;
    },
  };

  function makeEl(id, { hidden = false, open = false } = {}) {
    const el = {
      id,
      hidden,
      open,
      inert: false,
      isConnected: true,
      focusCount: 0,
      contains(target) {
        if (!target) return false;
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(selector) {
        if (selector === '[hidden], [inert]') {
          let cur = el;
          while (cur) {
            if (cur.hidden || cur.inert) return cur;
            cur = cur.parentElement;
          }
        }
        return null;
      },
      focus() {
        doc.activeElement = el;
        el.focusCount += 1;
      },
      showModal() { el.open = true; },
      close() { el.open = false; },
      parentElement: null,
    };
    return el;
  }

  const els = {
    world: makeEl('world'),
    'smartphone-shell': makeEl('smartphone-shell'),
    'inventory-panel': makeEl('inventory-panel', { hidden: true }),
    'phone-toggle': makeEl('phone-toggle'),
    'minimap-button': makeEl('minimap-button'),
    topbar: makeEl('topbar'),
    toolbar: makeEl('toolbar'),
    'modal-backdrop': makeEl('modal-backdrop', { hidden: true }),
    'postcard-lightbox': makeEl('postcard-lightbox', { hidden: true }),
    'confirm-dialog': makeEl('confirm-dialog', { hidden: true }),
  };
  els['phone-toggle'].parentElement = els.topbar;

  const doc = {
    hidden: false,
    visibilityState: 'visible',
    activeElement: els['phone-toggle'],
    getElementById(id) { return els[id] ?? null; },
    addEventListener() {},
    removeEventListener() {},
  };
  win.document = doc;

  const $ = id => els[id] ?? null;
  const visible = id => { const el = $(id); return Boolean(el && !el.hidden); };
  const modalBackgroundIds = ['world', 'topbar', 'minimap-button', 'toolbar'];
  const panelIds = ['inventory-panel'];

  const overlays = createOverlayManager({ window: win, document: doc, worldEl: els.world });
  const session = createPlaySession();
  session.start();

  let managedPanel = null;
  let welcomePanel = null;
  let panelReturnFocus = null;

  function closePanels() {
    welcomePanel = null;
    for (const id of panelIds) {
      const p = $(id);
      if (p) p.hidden = true;
    }
    session.close();
  }

  function dismissPanel() {
    closePanels();
  }

  function syncModalOverlay() {
    const phoneOpen = Boolean($('smartphone-shell')?.open);
    if (!phoneOpen) overlays.close('smartphone-shell');
    const lightboxOpen = visible('postcard-lightbox');
    const confirmOpen = visible('confirm-dialog');
    const activePanel = session.panel ?? welcomePanel;
    const hasModal = Boolean(activePanel) || lightboxOpen || confirmOpen;
    const backdrop = $('modal-backdrop');
    if (backdrop) backdrop.hidden = !hasModal;
    if (managedPanel !== activePanel) {
      if (managedPanel) overlays.close(managedPanel);
      managedPanel = activePanel;
      if (activePanel) {
        overlays.open(activePanel, {
          layer: 'modal',
          onClose: () => {
            if ((session.panel ?? welcomePanel) === activePanel) dismissPanel();
          },
          restoreFocusEl: panelReturnFocus,
        });
      }
    }
    if (lightboxOpen) {
      overlays.open('postcard-lightbox', {
        layer: 'confirm',
        onClose: () => {
          if (visible('postcard-lightbox')) {
            els['postcard-lightbox'].hidden = true;
            syncModalOverlay();
          }
        },
      });
    } else {
      overlays.close('postcard-lightbox');
    }
    if (confirmOpen) {
      overlays.open('confirm-dialog', {
        layer: 'confirm',
        onClose: () => {
          if (visible('confirm-dialog')) {
            els['confirm-dialog'].hidden = true;
            syncModalOverlay();
          }
        },
      });
    } else {
      overlays.close('confirm-dialog');
    }
    for (const id of modalBackgroundIds) {
      const el = $(id);
      if (el && id !== 'world') el.inert = hasModal || phoneOpen;
    }
    for (const id of panelIds) {
      const el = $(id);
      if (el) el.inert = confirmOpen || lightboxOpen || (Boolean(activePanel) && activePanel !== id);
    }
    const lightbox = $('postcard-lightbox');
    if (lightbox) lightbox.inert = confirmOpen || (Boolean(activePanel) && !lightboxOpen);
  }

  session.subscribe(() => syncModalOverlay());

  function openPhone() {
    els['smartphone-shell'].showModal();
    overlays.open('smartphone-shell', {
      layer: 'modal',
      element: els['smartphone-shell'],
      restoreFocusEl: els['phone-toggle'],
      onClose: () => els['smartphone-shell'].close(),
    });
    syncModalOverlay();
  }

  function closePhoneAsyncEvent() {
    overlays.close('smartphone-shell');
    syncModalOverlay();
  }

  function openBagFromPhone() {
    // Mirrors game-hud.mjs: closePhone(); panelButton.click();
    els['smartphone-shell'].close();
    panelReturnFocus = els.toolbar;
    session.open('inventory-panel');
    els['inventory-panel'].hidden = false;
    syncModalOverlay();
  }

  return {
    win,
    doc,
    els,
    overlays,
    session,
    syncModalOverlay,
    openPhone,
    closePhoneAsyncEvent,
    openBagFromPhone,
    snapshot() {
      return {
        phoneOpen: els['smartphone-shell'].open,
        sessionPanel: session.panel,
        managedPanel,
        worldInert: els.world.inert,
        minimapInert: els['minimap-button'].inert,
        topbarInert: els.topbar.inert,
        phoneToggleInert: Boolean(els['phone-toggle'].closest('[hidden], [inert]')),
        toolbarInert: els.toolbar.inert,
        backdropHidden: els['modal-backdrop'].hidden,
        invHidden: els['inventory-panel'].hidden,
        invInert: els['inventory-panel'].inert,
        worldBlocked: overlays.isWorldInputBlocked(),
      };
    },
  };
}

test('open phone -> open bag -> async phone close -> Escape restores minimap-button and phone-toggle non-inert', () => {
  const h = createHarness();
  h.openPhone();
  assert.equal(h.snapshot().minimapInert, true);
  assert.equal(h.snapshot().phoneToggleInert, true);

  h.openBagFromPhone();
  assert.equal(h.snapshot().sessionPanel, 'inventory-panel');
  assert.equal(h.snapshot().minimapInert, true);

  // Browser fires async dialog close event
  h.closePhoneAsyncEvent();
  assert.equal(h.snapshot().sessionPanel, 'inventory-panel');
  assert.equal(h.snapshot().minimapInert, true);

  // Press Escape
  h.win.dispatchKey('Escape');
  const after = h.snapshot();
  assert.equal(after.sessionPanel, null);
  assert.equal(after.managedPanel, null);
  assert.equal(after.phoneOpen, false);
  assert.equal(after.worldInert, false);
  assert.equal(after.minimapInert, false);
  assert.equal(after.topbarInert, false);
  assert.equal(after.phoneToggleInert, false);
  assert.equal(after.toolbarInert, false);
  assert.equal(after.backdropHidden, true);
  assert.equal(after.invHidden, true);
  assert.equal(after.worldBlocked, false);

  // Can open phone again
  h.openPhone();
  assert.equal(h.snapshot().phoneOpen, true);
  assert.equal(h.snapshot().worldBlocked, true);
  h.overlays.dispose();
});

test('nested confirm-dialog over inventory-panel keeps inventory-panel and background inert until both close', () => {
  const h = createHarness();
  h.openPhone();
  h.openBagFromPhone();
  h.closePhoneAsyncEvent();

  // Open confirm-dialog on top of inventory-panel
  h.els['confirm-dialog'].hidden = false;
  h.syncModalOverlay();
  const stacked = h.snapshot();
  assert.equal(stacked.invInert, true);
  assert.equal(stacked.minimapInert, true);
  assert.equal(stacked.worldBlocked, true);

  // First Escape closes only confirm-dialog
  h.win.dispatchKey('Escape');
  const afterFirst = h.snapshot();
  assert.equal(h.els['confirm-dialog'].hidden, true);
  assert.equal(afterFirst.sessionPanel, 'inventory-panel');
  assert.equal(afterFirst.invInert, false);
  assert.equal(afterFirst.minimapInert, true);
  assert.equal(afterFirst.worldBlocked, true);

  // Second Escape closes inventory-panel and restores background
  h.win.dispatchKey('Escape');
  const afterSecond = h.snapshot();
  assert.equal(afterSecond.sessionPanel, null);
  assert.equal(afterSecond.minimapInert, false);
  assert.equal(afterSecond.phoneToggleInert, false);
  assert.equal(afterSecond.worldInert, false);
  assert.equal(afterSecond.worldBlocked, false);
  h.overlays.dispose();
});

test('Escape before async smartphone-shell close event still clears stale overlay and restores non-inert state', () => {
  const h = createHarness();
  h.openPhone();
  h.openBagFromPhone();
  // Intentionally do NOT call h.closePhoneAsyncEvent() before Escape
  h.win.dispatchKey('Escape');
  const after = h.snapshot();
  assert.equal(after.phoneOpen, false);
  assert.equal(after.sessionPanel, null);
  assert.equal(after.managedPanel, null);
  assert.equal(after.worldInert, false);
  assert.equal(after.minimapInert, false);
  assert.equal(after.phoneToggleInert, false);
  assert.equal(after.worldBlocked, false);

  // Late async close event is a safe no-op
  h.closePhoneAsyncEvent();
  assert.equal(h.snapshot().minimapInert, false);
  assert.equal(h.snapshot().worldBlocked, false);
  h.overlays.dispose();
});
