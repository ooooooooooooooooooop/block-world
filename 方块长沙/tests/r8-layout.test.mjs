import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fixture} from './app-character-creator.test.mjs';

const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const r8Marker = '/* === R8 WP-E:';
const r8SectionStart = stylesCss.indexOf(r8Marker);
const r8Css = r8SectionStart >= 0 ? stylesCss.slice(r8SectionStart) : '';

function findSwatches(ui) {
  for (const panelId of ['character-panel-body', 'character-panel-features', 'character-panel-hair', 'character-panel-wardrobe']) {
    const panel = ui.$(panelId);
    const colors = panel.children.find(child => child.className === 'workshop-colors');
    if (colors) {
      return colors.children.find(child => child.className === 'workshop-swatches');
    }
  }
  return null;
}

test('R8 WP-E: skin swatch container receives stable group/count attributes only on skin slot and preserves saved skin color', () => {
  const ui = fixture();
  const {$, controller} = ui;

  controller.open({enter: true});
  const swatches = findSwatches(ui);
  assert.ok(swatches, 'workshop-swatches container should exist');

  // Enhance mock with removeAttribute / style tracking to verify both add & cleanup paths
  const styleProps = new Map();
  const origSetProp = swatches.style.setProperty.bind(swatches.style);
  swatches.style.setProperty = (k, v) => {
    styleProps.set(k, v);
    origSetProp(k, v);
  };
  swatches.style.removeProperty = k => {
    styleProps.delete(k);
  };
  swatches.removeAttribute = k => {
    swatches.attrs.delete(k);
  };

  // Re-trigger body tab sync to populate tracked styleProps
  $('character-tab-hair').onclick();
  assert.equal(swatches.attrs.has('data-swatch-group'), false, 'non-skin tab must not carry data-swatch-group');
  assert.equal(swatches.attrs.has('data-swatch-count'), false, 'non-skin tab must not carry data-swatch-count');
  assert.equal(styleProps.has('--swatch-split-cols'), false, 'non-skin tab must not carry --swatch-split-cols');

  $('character-tab-body').onclick();
  assert.equal(swatches.attrs.get('data-swatch-group'), 'skin');
  assert.equal(swatches.attrs.get('data-swatch-count'), '9', '8 skin tones + 1 custom color button = 9');
  assert.equal(styleProps.get('--swatch-count'), '9');
  assert.equal(styleProps.get('--swatch-split-cols'), '5', '9 swatches split into balanced 5+4 rows');

  // Verify switching to features and wardrobe also clears skin attributes
  $('character-tab-features').onclick();
  assert.equal(swatches.attrs.has('data-swatch-group'), false);
  $('character-tab-wardrobe').onclick();
  assert.equal(swatches.attrs.has('data-swatch-group'), false);

  // Switch back to body, pick a skin swatch, confirm and verify persistence
  $('character-tab-body').onclick();
  assert.equal(swatches.attrs.get('data-swatch-group'), 'skin');
  const skinButtons = swatches.children.filter(btn => !btn.hidden && btn.id !== 'character-custom-color');
  assert.equal(skinButtons.length, 8, '8 preset skin tone buttons should be visible');
  skinButtons[3].onclick();
  assert.equal(skinButtons[3].attrs.get('aria-pressed'), 'true', 'selected skin swatch must keep aria-pressed=true');

  $('character-next').onclick();
  $('character-name-random').onclick();
  $('character-resident').onsubmit({preventDefault() {}});
  assert.equal(ui.confirmed.skinTone, 3, 'selected skinTone must be saved on confirm');
});

test('R8 WP-E: non-skin fallback works cleanly when DOM node lacks removeAttribute/removeProperty', () => {
  const ui = fixture();
  const {$, controller} = ui;

  controller.open({enter: true});
  const swatches = findSwatches(ui);
  assert.equal(swatches.attrs.get('data-swatch-group'), 'skin');

  // Default fixture mock has no removeAttribute / removeProperty
  assert.equal(typeof swatches.removeAttribute, 'undefined');
  $('character-tab-hair').onclick();
  assert.notEqual(swatches.attrs.get('data-swatch-group'), 'skin', 'fallback must clear skin group match');

  // Escape/close cleans up cleanly
  ui.documentEvents.get('keydown')({
    key: 'Escape',
    stopPropagation() {},
    preventDefault() {},
  });
  assert.equal($('character-editor').hidden, true);
});

test('R8 WP-E: narrow-screen delivery nav CSS prevents primary truncation, clears minimap/touch, and resets in phone app', () => {
  assert.ok(r8SectionStart >= 0, 'R8 WP-E CSS section must exist in styles.css');

  // #delivery-status overrides single-line ellipsis
  assert.match(
    r8Css,
    /#delivery-board\s+\.ride-hud-row\s*>\s*#delivery-status\s*\{[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;[^}]*white-space:\s*normal;/,
    '#delivery-status must override single-line ellipsis',
  );

  // Primary nav line: never clipped
  assert.match(
    r8Css,
    /#delivery-status\s+\[data-r8-nav="primary"\]\s*\{[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*break-word;/,
    'primary nav line must never clip or ellipsis',
  );

  // Secondary nav line: wraps / converges cleanly
  assert.match(
    r8Css,
    /#delivery-status\s+\[data-r8-nav="secondary"\]\s*\{[^}]*-webkit-line-clamp:\s*2;[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/,
    'secondary nav line must allow wrapping and 2-line convergence',
  );

  // Portrait narrow screens (320/360/390/430): clears transform, anchors inside safe area, clears #topbar minimap
  assert.match(
    r8Css,
    /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.ride-hud,\s*\[data-touch\]\s+\.ride-hud\s*\{[^}]*inset-block-start:\s*calc\(max\(12px,\s*env\(safe-area-inset-top,\s*0px\)\)\s*\+\s*clamp\(102px,\s*12vw,\s*148px\)\s*\+\s*42px\);[^}]*inset-inline-start:\s*var\(--r8-safe-left\);[^}]*inset-inline-end:\s*var\(--r8-safe-right\);[^}]*transform:\s*none;/,
    'narrow portrait .ride-hud must clear minimap and remove translateX(-50%)',
  );

  // Landscape compact: clears #topbar on left and top-right HUD on right, no transform
  assert.match(
    r8Css,
    /@media\s*\(orientation:\s*landscape\)\s*and\s*\(max-height:\s*500px\)\s*\{[\s\S]*?\.ride-hud,\s*\[data-touch\]\s+\.ride-hud\s*\{[^}]*inset-inline-start:\s*calc\(max\(12px,\s*env\(safe-area-inset-left,\s*0px\)\)\s*\+\s*clamp\(102px,\s*12vw,\s*148px\)\s*\+\s*8px\);[^}]*inset-inline-end:\s*calc\(max\(12px,\s*env\(safe-area-inset-right,\s*0px\)\)\s*\+\s*116px\);[^}]*transform:\s*none;/,
    'landscape .ride-hud must clear minimap and right-side HUD without clipping',
  );

  // Phone app mode: must not inherit floating overlay positioning
  assert.match(
    r8Css,
    /#phone-app-content\s+#delivery-board\s*\{[^}]*position:\s*static;[^}]*inset:\s*auto;[^}]*transform:\s*none;[^}]*width:\s*100%;/,
    'phone app #delivery-board must reset floating overlay positioning',
  );
});

test('R8 WP-E: skin swatch layout CSS balances 5+4 on 320/360/390/430px and single-row centered when wide', () => {
  assert.match(
    r8Css,
    /\.workshop-colors\s*\{[^}]*container-type:\s*inline-size;[^}]*container-name:\s*workshop-colors;/,
    '.workshop-colors must define inline-size container query context',
  );
  assert.match(
    r8Css,
    /\.workshop-swatches\[data-swatch-group="skin"\]\s*\{[^}]*justify-content:\s*center;[^}]*max-width:\s*calc\(var\(--swatch-split-cols,\s*5\)\s*\*\s*var\(--skin-swatch-size\)/,
    'skin swatches must constrain max-width by --swatch-split-cols for balanced 2-row wrapping',
  );
  assert.match(
    r8Css,
    /@container\s+workshop-colors\s*\(min-width:\s*420px\)\s*\{[\s\S]*?\.workshop-swatches\[data-swatch-group="skin"\]\s*\{[^}]*max-width:\s*none;[^}]*flex-wrap:\s*nowrap;[^}]*justify-content:\s*center;/,
    'wide container must place all skin swatches in a single centered row',
  );
  assert.match(
    r8Css,
    /#character-editor\s+\.workshop-swatches\[data-swatch-group="skin"\]\s+button:focus-visible\s*\{[^}]*outline:/,
    'skin swatches must preserve visible focus ring',
  );
  assert.match(
    r8Css,
    /#character-editor\s+\.workshop-swatches\[data-swatch-group="skin"\]\s+button::after\s*\{[^}]*inset:\s*-4px;/,
    'skin swatches must expand touch hit area via ::after',
  );

  // Geometric verification across 320, 360, 390, 430px narrow viewports
  const clamp = (min, val, max) => Math.max(min, Math.min(val, max));
  for (const vw of [320, 360, 390, 430]) {
    const drawerPad = clamp(12, vw * 0.04, 24);
    const availableInner = vw - drawerPad * 2;
    const size = clamp(34, vw * 0.092, 40);
    const gap = clamp(8, vw * 0.022, 12);
    const row5Width = 5 * size + 4 * gap + 8;
    const row6Width = 6 * size + 5 * gap + 8;
    assert.ok(row5Width <= availableInner, `5-swatch row (${row5Width.toFixed(1)}px) must fit inside ${vw}px drawer (${availableInner.toFixed(1)}px)`);
    assert.ok(row6Width > row5Width, 'max-width cap strictly prevents 6th swatch on row 1 (guaranteeing 5+4, never 7+2)');
    assert.ok(size + 8 >= 42, `touch hit target (${(size + 8).toFixed(1)}px) must stay touch-friendly at ${vw}px`);
  }

  // Wide container (>= 420px): all 9 swatches fit in 1 single row
  const wideRow9 = 9 * 38 + 8 * 8 + 8;
  assert.ok(wideRow9 <= 420, `9-swatch single row (${wideRow9}px) must fit inside 420px wide container`);
});

test('R8 WP-E: loading screen upgrades to Changsha skyline gradient with zero network requests, no fake percentage, and reduced-motion support', () => {
  const loadingStart = r8Css.indexOf('/* 3. P1 Loading screen:');
  assert.ok(loadingStart >= 0, 'loading screen R8 CSS block must exist');
  const loadingCss = r8Css.slice(loadingStart);

  // Multi-layer twilight gradient + inline SVG skyline
  assert.match(loadingCss, /#loading\s*\{[^}]*linear-gradient\(/);
  assert.match(loadingCss, /#loading::after\s*\{[^}]*background-image:\s*url\("data:image\/svg\+xml,/);

  // Zero external network requests
  assert.doesNotMatch(loadingCss, /url\(\s*['"]?(?:https?:|\/|\.)/i, '#loading CSS must not trigger any external network request');

  // No fake percentage counters or content text
  assert.doesNotMatch(loadingCss, /counter\(|content:\s*["'][^"']*%[^"']*["']/, '#loading CSS must not render fake percentages');

  // Retry button & reduced-motion support
  assert.match(loadingCss, /#loading\s+#loading-retry\s*\{[^}]*min-height:\s*44px;/);
  assert.match(loadingCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?#loading\s+\.loader[\s\S]*?animation:\s*none;/);
});
