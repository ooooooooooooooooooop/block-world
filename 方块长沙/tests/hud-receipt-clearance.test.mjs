import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { observeActionClearance, syncFishingHud } from '../src/game-hud.mjs';

function fixture(anchors = false) {
  const props = new Map();
  const events = new Map();
  let reads = 0;
  const bar = {
    top: 606,
    getBoundingClientRect() {
      reads++;
      return { top: this.top, height: this.hidden ? 0 : 716 - this.top };
    },
  };
  const view = {
    innerHeight: 800,
    CSS: { supports: () => anchors },
    ResizeObserver: class {
      constructor(update) { this.update = update; }
      observe(node, options) {
        assert.equal(node, bar);
        assert.equal(options.box, 'border-box');
        events.set('layout', this.update);
      }
      disconnect() { events.delete('layout'); }
    },
    addEventListener: (type, cb) => events.set(type, cb),
    removeEventListener: (type, cb) => {
      assert.equal(events.get(type), cb);
      events.delete(type);
    },
  };
  const doc = {
    defaultView: view,
    documentElement: { style: {
      setProperty: (name, value) => props.set(name, value),
      removeProperty: name => props.delete(name),
    } },
    getElementById: id => id === 'street-life-bar' ? bar : null,
  };
  return { doc, view, bar, events, props, reads: () => reads };
}

test('fallback uses the laid-out upper edge after wrapping, resize and closing', () => {
  const { doc, view, bar, events, props, reads } = fixture();
  const stop = observeActionClearance(doc);
  const clearance = () => props.get('--hud-action-clearance');
  assert.equal(reads(), 0);
  events.get('layout')();
  assert.equal(clearance(), '204px');
  bar.top = 557.75;
  events.get('layout')();
  assert.equal(clearance(), '253px');
  view.innerHeight = 844;
  bar.top = 546;
  events.get('resize')();
  assert.equal(clearance(), '308px');
  bar.hidden = true;
  events.get('layout')();
  assert.equal(clearance(), undefined);
  stop();
  assert.equal(events.size, 0);
});

test('native anchors follow the shared bar without per-frame layout reads', () => {
  const { doc, events, props, reads } = fixture(true);
  observeActionClearance(doc);
  syncFishingHud(doc, { venue: { inside: true, atExit: true, venue: { name: '茶铺' } } });
  assert.equal(events.size, 0);
  assert.equal(reads(), 0);
  assert.equal(props.size, 0);
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /#street-life-bar\s*\{\s*anchor-name: --street-actions/);
  assert.match(css, /#toast\.show\s*\{[^}]*anchor\(--street-actions top, 158px\) \+ 10px/);
  assert.match(css, /\[data-touch\]:has\(#street-life-bar:not\(\[hidden\]\)\) #toast\.show\s*\{[^}]*bottom: auto;[^}]*right:/);
});
