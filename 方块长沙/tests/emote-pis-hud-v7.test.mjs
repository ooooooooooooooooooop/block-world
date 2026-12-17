import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { EMOTES } from '../src/social-emotes.mjs';
import { buildEmoteWheel, emoteSectorAt, EMOTE_WHEEL_DEADZONE_PX } from '../src/emote-wheel-ui.mjs';
import { buildPisTicker } from '../src/transit-pis-hud.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readLayer(name) {
  const css = readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(path.join(ROOT, `styles-v7/${name}.css`), 'utf8');
}

function createMockDoc() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.hidden = false;
      this.tabIndex = -1;
      this.type = '';
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._textContent = '';
      this._listeners = new Map();
      this.clientWidth = 0;
      this.scrollWidth = 0;
      this.style = {
        _props: new Map(),
        setProperty(key, val) {
          this._props.set(key, String(val));
        },
        getPropertyValue(key) {
          return this._props.get(key) ?? '';
        },
        width: '',
      };
    }

    get innerHTML() {
      return '';
    }

    set innerHTML(_val) {
      throw new Error('innerHTML assignment is forbidden; use textContent');
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }

    set textContent(val) {
      this._textContent = String(val ?? '');
    }

    get firstChild() {
      return this.children[0] ?? null;
    }

    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }

    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }

    dispatch(type, event = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of set) fn(event);
    }

    queryAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) child.queryAll(predicate, out);
      return out;
    }

    findClass(cls) {
      return this.queryAll((node) => node.className.split(/\s+/).includes(cls))[0] ?? null;
    }

    findAllClass(cls) {
      return this.queryAll((node) => node.className.split(/\s+/).includes(cls));
    }
  }

  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

test('emoteSectorAt: 8-direction and 18px deadzone truth table', () => {
  assert.equal(EMOTE_WHEEL_DEADZONE_PX, 18);

  // Deadzone (< 18px)
  const deadCases = [
    [0, 0],
    [10, 0],
    [0, -17.9],
    [-12, 12], // hypot ~16.97
    [NaN, 50],
    [50, Infinity],
  ];
  for (const [dx, dy] of deadCases) {
    assert.equal(emoteSectorAt(dx, dy, 8), -1, `expected deadzone for (${dx}, ${dy})`);
  }

  // Invalid sector count
  assert.equal(emoteSectorAt(50, 0, 0), -1);
  assert.equal(emoteSectorAt(50, 0, -4), -1);

  // 8 clockwise directions starting from North (0 = top)
  const dirCases = [
    [0, -50, 0, 'N'],
    [50, -50, 1, 'NE'],
    [50, 0, 2, 'E'],
    [50, 50, 3, 'SE'],
    [0, 50, 4, 'S'],
    [-50, 50, 5, 'SW'],
    [-50, 0, 6, 'W'],
    [-50, -50, 7, 'NW'],
  ];
  for (const [dx, dy, expected, label] of dirCases) {
    assert.equal(emoteSectorAt(dx, dy, 8), expected, `direction ${label} (${dx}, ${dy})`);
  }
});

test('buildEmoteWheel: open/move/confirm, deadzone cancel, consent flag, keyboard & gamepad', () => {
  const doc = createMockDoc();
  const sampleEmotes = [
    ...EMOTES.slice(0, 6),
    EMOTES.find((e) => e.id === 'high-five'),
    EMOTES.find((e) => e.id === 'cheers-clink'),
  ];
  assert.equal(sampleEmotes.length, 8);

  const picked = [];
  let cancels = 0;

  const wheel = buildEmoteWheel(doc, {
    emotes: sampleEmotes,
    onPick: (p) => picked.push(p),
    onCancel: () => { cancels += 1; },
    requiresConsent: (id) => id === 'high-five' || id === 'cheers-clink',
  });

  // Never auto-opens
  assert.equal(wheel.isOpen(), false);
  assert.equal(wheel.el.hidden, true);
  assert.equal(wheel.el.dataset.open, 'false');

  // Open at (200, 300)
  wheel.open(200, 300);
  assert.equal(wheel.isOpen(), true);
  assert.equal(wheel.el.hidden, false);
  assert.equal(wheel.el.style.getPropertyValue('--wheel-x'), '200px');
  assert.equal(wheel.el.style.getPropertyValue('--wheel-y'), '300px');

  // Move inside deadzone -> confirm triggers cancel, not pick
  assert.equal(wheel.pointerMove(205, 305), -1);
  assert.equal(wheel.confirm(), null);
  assert.equal(wheel.isOpen(), false);
  assert.equal(cancels, 1);
  assert.equal(picked.length, 0);

  // Pick solo emote at North (index 0: wave)
  wheel.open(200, 300);
  assert.equal(wheel.pointerMove(200, 240), 0);
  const soloPick = wheel.confirm();
  assert.equal(soloPick.emoteId, 'wave');
  assert.equal(soloPick.consent, false);
  assert.equal(soloPick.requiresConsent, false);
  assert.equal(picked.length, 1);

  // Pick consent-required pair emote at West (index 6: high-five)
  wheel.open(200, 300);
  assert.equal(wheel.pointerMove(140, 300), 6);
  const pairPick = wheel.confirm();
  assert.equal(pairPick.emoteId, 'high-five');
  assert.equal(pairPick.consent, true);
  assert.equal(pairPick.requiresConsent, true);
  assert.equal(picked.length, 2);
  assert.equal(picked[1].consent, true);

  // Consent badge exists only on consent-required sectors
  const sectors = wheel.el.findAllClass('v7-emote-sector');
  assert.equal(sectors.length, 8);
  assert.equal(sectors[0].dataset.requiresConsent, 'false');
  assert.equal(sectors[6].dataset.requiresConsent, 'true');
  assert.ok(sectors[6].findClass('v7-emote-consent-tag'));

  // Keyboard Escape cancels
  wheel.open(100, 100);
  let prevented = false;
  wheel.handleKeyDown({ code: 'Escape', preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(wheel.isOpen(), false);
  assert.equal(cancels, 2);

  // Keyboard Digit8 picks index 7 (cheers-clink, requiresConsent=true)
  wheel.open(100, 100);
  wheel.handleKeyDown({ code: 'Digit8', preventDefault: () => {} });
  assert.equal(wheel.isOpen(), false);
  assert.equal(picked.at(-1).emoteId, 'cheers-clink');
  assert.equal(picked.at(-1).consent, true);

  // Gamepad stick selects sector & deadzone
  wheel.open(100, 100);
  assert.equal(wheel.gamepadStick(0.1, 0.1), -1);
  assert.equal(wheel.gamepadStick(1, 0), 2);
  const padPick = wheel.confirm();
  assert.equal(padPick.emoteId, sampleEmotes[2].id);

  // Touch / button click picks directly
  wheel.open(100, 100);
  sectors[1].dispatch('click');
  assert.equal(wheel.isOpen(), false);
  assert.equal(picked.at(-1).emoteId, sampleEmotes[1].id);

  wheel.dispose();
});

test('buildPisTicker: auto-hides on empty summary, renders line/station/transfers/progress/dialect provenance via textContent', () => {
  const doc = createMockDoc();
  const ticker = buildPisTicker(doc);

  // Starts hidden (never auto-pops up)
  assert.equal(ticker.el.hidden, true);
  assert.equal(ticker.el.dataset.visible, 'false');

  // Empty / invalid / non-riding summaries auto-hide
  assert.equal(ticker.update(null), false);
  assert.equal(ticker.el.hidden, true);
  assert.equal(ticker.update(undefined), false);
  assert.equal(ticker.el.hidden, true);
  assert.equal(ticker.update({}), false);
  assert.equal(ticker.el.hidden, true);
  assert.equal(ticker.update({ announcement: {} }), false);
  assert.equal(ticker.el.hidden, true);
  assert.equal(
    ticker.update({
      riding: false,
      announcement: { lineId: 'line-2', nextStopName: '五一广场' },
    }),
    false,
  );
  assert.equal(ticker.el.hidden, true);

  // Valid summary renders all fields cleanly
  const summary = {
    style: 'led-strip',
    locale: 'zh',
    nowS: 120,
    reducedMotion: false,
    announcement: {
      phase: 'approaching',
      lineId: 'line-2',
      lineName: '2号线',
      lineNameEn: 'Line 2',
      lineColour: '#00a0e9',
      currentStopName: '橘子洲',
      currentStopNameEn: 'Orange Isle',
      nextStopName: '五一广场',
      nextStopNameEn: 'Wuyi Square',
      transfers: [
        { lineId: 'line-1', ref: '1', name: '1号线', nameEn: 'Line 1', colour: '#e60012', colourSource: 'data' },
      ],
      dialect: {
        text: '各位乘客注意哒，下一站五一广场，莫坐过站咯。',
        provenance: 'authored-local',
        label: '长沙话',
      },
      provenance: {
        doorSide: 'unmapped',
        transfers: 'osm-derived',
        dialect: 'authored-local',
      },
    },
    arrivals: [
      { index: 0, etaS: 24, etaMin: 0, arrivingSoon: true, approx: true, provenance: 'estimated', labelZh: '约即将进站', labelEn: '~Arriving' },
    ],
    screenReader: '2号线即将到达五一广场站，可换乘1号线。',
  };

  // Simulate overflow on track element
  const track = ticker.el.findClass('v7-pis-track');
  track.clientWidth = 180;
  track.scrollWidth = 340;

  assert.equal(ticker.update(summary), true);
  assert.equal(ticker.el.hidden, false);
  assert.equal(ticker.el.dataset.visible, 'true');
  assert.equal(ticker.el.dataset.phase, 'approaching');
  assert.equal(ticker.el.style.getPropertyValue('--pis-line-colour'), '#00A0E9');
  assert.equal(ticker.el.dataset.overflow, 'true');
  assert.equal(ticker.el.dataset.dialectProvenance, 'authored-local');
  assert.equal(ticker.el.dataset.transfersProvenance, 'osm-derived');

  assert.equal(ticker.el.findClass('v7-pis-line-badge').textContent, '2号线');
  assert.equal(ticker.el.findClass('v7-pis-station-zh').textContent, '五一广场');
  assert.equal(ticker.el.findClass('v7-pis-station-en').textContent, 'Wuyi Square');

  const dialectEl = ticker.el.findClass('v7-pis-dialect');
  assert.equal(dialectEl.hidden, false);
  assert.equal(dialectEl.dataset.provenance, 'authored-local');
  assert.equal(dialectEl.dataset.label, '长沙话');
  assert.match(dialectEl.textContent, /五一广场/);

  const transferBadges = ticker.el.findAllClass('v7-pis-transfer-badge');
  assert.equal(transferBadges.length, 1);
  assert.equal(transferBadges[0].textContent, '1号线');
  assert.equal(transferBadges[0].style.getPropertyValue('--transfer-colour'), '#E60012');

  const etaEl = ticker.el.findClass('v7-pis-eta');
  assert.equal(etaEl.textContent, '约即将进站');
  assert.equal(etaEl.dataset.approx, 'true');
  assert.equal(etaEl.dataset.provenance, 'estimated');

  const barEl = ticker.el.findClass('v7-pis-progress-bar');
  const pct = Number(barEl.getAttribute('aria-valuenow'));
  assert.ok(pct >= 85 && pct <= 100, `expected approaching progress >= 85, got ${pct}`);

  // Reduced motion disables marquee overflow even when scrollWidth > clientWidth
  assert.equal(ticker.update({ ...summary, reducedMotion: true }), true);
  assert.equal(ticker.el.dataset.reducedMotion, 'true');
  assert.equal(ticker.el.dataset.overflow, 'false');

  // Explicit hide
  ticker.hide();
  assert.equal(ticker.el.hidden, true);
  assert.equal(ticker.el.dataset.visible, 'false');

  // Empty summary after visible state auto-hides
  assert.equal(ticker.update(summary), true);
  assert.equal(ticker.el.hidden, false);
  assert.equal(ticker.update({}), false);
  assert.equal(ticker.el.hidden, true);
});

test('CSS layer (K4 dual-source) & source redlines', () => {
  const css = readLayer('emote-pis');
  assert.match(css, /\.v7-emote-wheel\b/);
  assert.match(css, /--v7-gold/);
  assert.match(css, /--v7-surface-0/);
  assert.match(css, /\.v7-pis-ticker\b[\s\S]*?height:\s*36px/);
  assert.match(css, /border-left:\s*4px\s+solid\s+var\(--pis-line-colour/);
  assert.match(css, /@keyframes\s+v7-pis-marquee/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /text-overflow:\s*ellipsis/);
  assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/);
  assert.match(css, /@supports\s*\(backdrop-filter:\s*blur\(1px\)\)/);
  assert.match(css, /\[data-touch\]/);
  assert.equal((css.match(/!important/g) ?? []).length, 0);

  for (const rel of ['src/emote-wheel-ui.mjs', 'src/transit-pis-hud.mjs']) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /requestAnimationFrame/, `${rel} must not contain requestAnimationFrame`);
    assert.doesNotMatch(src, /PointLight/, `${rel} must not contain PointLight`);
    assert.doesNotMatch(src, /isArtBenchContext|artBench|\bbench=/, `${rel} must not contain bench branches`);
    assert.doesNotMatch(src, /innerHTML/, `${rel} must not use innerHTML`);
  }
});
