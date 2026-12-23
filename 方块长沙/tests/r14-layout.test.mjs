import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {bindPixelEditor} from '../src/character-pixel-editor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const stylesCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

test('R14 WP-D: HUD mutual-exclusion zones keep >= 8px vertical separation between #r13-keys, #npc-hint and #street-life-bar', () => {
  assert.match(indexHtml, /<div id="r13-keys" hidden aria-label="快捷操作提示"><\/div>/);
  const r14Section = stylesCss.slice(stylesCss.indexOf('/* === R14 WP-D:'));
  assert.ok(r14Section.length > 0, 'R14 WP-D CSS section must exist');
  assert.match(r14Section, /#r13-keys\s*\{[^}]*bottom:\s*88px;/s);
  assert.match(
    r14Section,
    /body:has\(#r13-keys:not\(\[hidden\]\):not\(:empty\)\)\s*#npc-hint,\s*body:has\(#r13-keys:not\(\[hidden\]\):not\(:empty\)\)\s*#street-life-bar\s*\{[^}]*bottom:\s*136px;/s,
  );
  // 136px bottom minus (88px + <=36px single-line pill height) = >=12px gap (>= 8px contract)
  assert.ok(136 - (88 + 36) >= 8);
});

test('R14 WP-D: mobile 390x844 route card docks compactly near top away from viewport center', () => {
  const r14Section = stylesCss.slice(stylesCss.indexOf('/* === R14 WP-D:'));
  assert.match(
    r14Section,
    /@media\s*\(max-width:\s*700px\)\s*\{[^]*?#route-card,\s*\[data-touch\]\s*#route-card,[^}]*top:\s*calc\(max\(12px,\s*env\(safe-area-inset-top,\s*0px\)\)\s*\+\s*138px\);[^}]*bottom:\s*auto;[^}]*max-height:\s*112px;/s,
  );
});

test('R14 WP-D: taxi destination input uses dark glassmorphism theme and bottom buttons clear Home bar', () => {
  const r14Section = stylesCss.slice(stylesCss.indexOf('/* === R14 WP-D:'));
  assert.match(
    r14Section,
    /#phone-app-content\s+input\[data-taxi-search\][^}]*background:\s*rgba\(18,\s*32,\s*48,\s*0\.78\);[^}]*backdrop-filter:\s*blur\(10px\);[^}]*color-scheme:\s*dark;/s,
  );
  assert.match(
    r14Section,
    /#smartphone-shell\s+#phone-app-content\s*\{[^}]*padding-bottom:\s*calc\(64px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\);/s,
  );
  assert.match(
    r14Section,
    /#phone-app-content\s+\[data-taxi-extra\]\s*\{[^}]*padding-bottom:\s*calc\(16px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\);/s,
  );
});

test('R14 WP-D: help panel aligns Esc copy with idle-open behavior and places recovery CTA above key table on first screen', () => {
  const helpMatch = indexHtml.match(/<section id="help-panel"[\s\S]*?<\/section>/);
  assert.ok(helpMatch, '#help-panel must exist in index.html');
  const helpHtml = helpMatch[0];
  assert.match(helpHtml, /<dt>Esc<\/dt><dd>有面板时关闭当前面板；空闲时打开帮助<\/dd>/);
  const recoveryIdx = helpHtml.indexOf('id="help-recover-button"');
  const keysIdx = helpHtml.indexOf('class="help-keys"');
  assert.ok(recoveryIdx > 0 && keysIdx > 0, 'both help-recover-button and help-keys must exist');
  assert.ok(recoveryIdx < keysIdx, 'help-recover-button must appear before help-keys so it is visible on first screen');
});

test('R14 WP-D: mobile map legend is compact, search icon is unclipped SVG, and favorite chip has clear scroll room', () => {
  assert.match(indexHtml, /<label class="search"><span class="map-search-icon" aria-hidden="true"><svg[\s\S]*?<\/svg><\/span><input id="poi-search"/);
  const r14Section = stylesCss.slice(stylesCss.indexOf('/* === R14 WP-D:'));
  assert.match(r14Section, /#map-panel\s+\.map-sidebar-body\s*>\s*\.search\s*>\s*input#poi-search\s*\{[^}]*border:\s*0\s*!important;/s);
  assert.match(r14Section, /#map-panel\s+\.map-navigation-legend\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*overflow-x:\s*auto;/s);
  assert.match(r14Section, /#map-panel\s+#map-category-filters\s+\.map-cat-chip\[data-map-cat="favorite"\]\s*\{[^}]*margin-inline-end:\s*8px;/s);
});

test('R14 WP-D: 16x16 decal board fits above Next bar and bottom row (y=15) hits accurately via pointer events', () => {
  const r14Section = stylesCss.slice(stylesCss.indexOf('/* === R14 WP-D:'));
  assert.match(r14Section, /#character-panel-decal\s+\.workshop-board\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*1;/s);
  assert.match(r14Section, /#character-options\s*\{[^}]*padding-bottom:\s*36px;/s);

  // Verify 16x16 bottom-row (row index 15) painting via bindPixelEditor
  const listeners = new Map();
  let lastCommitted = null;
  const parentStyle = new Map();
  const canvas = {
    width: 0,
    height: 0,
    parentElement: {
      style: {setProperty: (k, v) => parentStyle.set(k, v)},
    },
    getContext() {
      return {
        createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
        putImageData() {},
      };
    },
    getBoundingClientRect() {
      return {left: 100, top: 200, width: 256, height: 256};
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
    focus() {},
    setPointerCapture() {},
    hasPointerCapture() { return false; },
    releasePointerCapture() {},
  };
  const editor = bindPixelEditor({
    canvas,
    onLive() {},
    onCommit(bytes) { lastCommitted = bytes; },
    onPick() {},
  });
  editor.setColor('#F35649');
  editor.setTool('pen');

  // Paint three cells on the very last row (y = 15): x = 0, 7, 15
  for (const col of [0, 7, 15]) {
    const clientX = 100 + col * 16 + 8;
    const clientY = 200 + 15 * 16 + 12; // inside bottom row y=15
    listeners.get('pointerdown')({
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX,
      clientY,
      preventDefault() {},
    });
    listeners.get('pointerup')({pointerId: 1});
    assert.ok(lastCommitted, `commit should fire for (${col}, 15)`);
    const offset = (15 * 16 + col) * 4;
    assert.deepEqual(
      [lastCommitted[offset], lastCommitted[offset + 1], lastCommitted[offset + 2], lastCommitted[offset + 3]],
      [0xf3, 0x56, 0x49, 255],
      `bottom row pixel (${col}, 15) must be painted`,
    );
  }
});
