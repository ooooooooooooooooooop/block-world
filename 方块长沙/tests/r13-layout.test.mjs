import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layoutMetroMarkers, formatMetroClusterLabel } from '../src/metro-map-layer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');

function overlapArea(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, w) * Math.max(0, h);
}

function assertMarkersClean(markers, { width, height, minGap = 2 }) {
  for (let i = 0; i < markers.length; i++) {
    const { rect, label } = markers[i];
    assert.ok(rect.x >= 1, `${label} left edge out of bounds: ${rect.x}`);
    assert.ok(rect.y >= 1, `${label} top edge out of bounds: ${rect.y}`);
    assert.ok(rect.x + rect.width <= width - 1, `${label} right edge out of bounds: ${rect.x + rect.width} > ${width - 1}`);
    assert.ok(rect.y + rect.height <= height - 1, `${label} bottom edge out of bounds: ${rect.y + rect.height} > ${height - 1}`);
    for (let j = i + 1; j < markers.length; j++) {
      const other = markers[j].rect;
      assert.equal(overlapArea(rect, other), 0, `${label} overlaps ${markers[j].label}`);
      const gapX = Math.max(rect.x - (other.x + other.width), other.x - (rect.x + rect.width));
      const gapY = Math.max(rect.y - (other.y + other.height), other.y - (rect.y + rect.height));
      assert.ok(
        Math.max(gapX, gapY) >= minGap - 1e-6,
        `${label} and ${markers[j].label} closer than ${minGap}px (gapX=${gapX}, gapY=${gapY})`
      );
    }
  }
}

test('index.html pre-allocates #r13-keys and #r13-work-orders while preserving existing core IDs', () => {
  assert.match(html, /<div\s+id="r13-keys"[^>]*\bhidden\b[^>]*><\/div>/);
  assert.match(html, /<div\s+id="r13-work-orders"[^>]*\bhidden\b[^>]*><\/div>/);
  for (const id of [
    'touch-actions',
    'touch-sprint',
    'touch-jump',
    'phone-toggle',
    'map-category-filters',
    'district-filter',
    'poi-list',
    'poi-detail',
    'map-route-banner',
    'character-next',
    'inventory-panel',
    'shop-panel',
    'modal-backdrop',
    'toast',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing preserved ID #${id}`);
  }
  const scrollSection = html.slice(html.indexOf('class="map-sidebar-scroll"'));
  assert.ok(
    scrollSection.indexOf('id="r13-work-orders"') < scrollSection.indexOf('id="poi-list"'),
    '#r13-work-orders must sit inside .map-sidebar-scroll before #poi-list'
  );
});

test('styles.css keeps map filters non-shrinking, horizontally scrollable on mobile, and disables dual sticky in #poi-detail', () => {
  const r13Section = css.slice(css.indexOf('/* === R13 WP-C:'));
  assert.ok(r13Section.length > 0, 'Missing R13 WP-C CSS block');

  // Search, category filters, district select must not shrink vertically
  assert.match(
    r13Section,
    /#map-panel\s+\.map-sidebar-body\s*>\s*\.search[\s\S]*?#map-category-filters[\s\S]*?#district-filter[\s\S]*?flex-shrink:\s*0;/
  );
  // Mobile category row horizontal scroll + explicit min-height
  assert.match(r13Section, /@media\s*\(max-width:\s*700px\)[\s\S]*?#map-panel\s+#map-category-filters[\s\S]*?flex-wrap:\s*nowrap;[\s\S]*?overflow-x:\s*auto;[\s\S]*?min-height:\s*\d+px;/);
  // List owns remaining height
  assert.match(r13Section, /#map-panel\s+\.map-sidebar-scroll\s*>\s*#poi-list[\s\S]*?flex:\s*1\s+1\s+0%;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/);
  // Dual position: sticky removed from #poi-detail
  assert.doesNotMatch(css, /#poi-detail\s+\.quick-travel-status\s*\{[^}]*position:\s*sticky/);
  assert.doesNotMatch(css, /#poi-detail\s+:is\(\.detail-actions,\s*\.detail-action-group,\s*\.poi-actions\)\s*\{[^}]*position:\s*sticky/);
  assert.match(r13Section, /#poi-detail\s+\.quick-travel-status,[\s\S]*?position:\s*static\s*!important;/);
});

test('styles.css prevents unreachable banner vertical text squeezing and button clipping', () => {
  const r13Section = css.slice(css.indexOf('/* === R13 WP-C:'));
  assert.match(r13Section, /#map-panel\s+\.map-route-banner\s*\{[\s\S]*?flex-wrap:\s*wrap;/);
  assert.match(r13Section, /#map-panel\s+\.map-route-banner\s*>\s*span\s*\{[\s\S]*?flex:\s*1\s+1\s+100%;[\s\S]*?white-space:\s*normal;/);
  assert.match(r13Section, /#map-panel\s+\.map-route-banner\s+\.map-route-cancel\s*\{[\s\S]*?max-width:\s*100%;[\s\S]*?white-space:\s*normal;/);
});

test('styles.css mobile touch controls and phone toggle share safe-area geometry with >= 8px gap and zero overlap', () => {
  const r13Section = css.slice(css.indexOf('/* === R13 WP-C:'));
  const gapMatch = r13Section.match(/--r13-control-gap:\s*(\d+)px;/);
  const phoneSizeMatch = r13Section.match(/--r13-phone-size:\s*(\d+)px;/);
  assert.ok(gapMatch && phoneSizeMatch, 'Missing R13 touch safe-area CSS variables');

  const gap = Number(gapMatch[1]);
  const phoneSize = Number(phoneSizeMatch[1]);
  const safeBottom = 12;
  const safeRight = 8;
  assert.ok(gap >= 8, `Expected control gap >= 8px, got ${gap}px`);

  // Simulate 390x844 mobile viewport geometry for #phone-toggle, #touch-sprint, #touch-jump
  const viewport = { width: 390, height: 844 };
  const phoneRect = {
    x: viewport.width - safeRight - phoneSize,
    y: viewport.height - safeBottom - phoneSize,
    width: phoneSize,
    height: phoneSize,
  };
  const actionsBottom = safeBottom + phoneSize + gap;
  const btnWidth = 56;
  const btnHeight = 44;
  const jumpRect = {
    x: viewport.width - safeRight - btnWidth,
    y: viewport.height - actionsBottom - btnHeight,
    width: btnWidth,
    height: btnHeight,
  };
  const sprintRect = {
    x: jumpRect.x - gap - btnWidth,
    y: jumpRect.y,
    width: btnWidth,
    height: btnHeight,
  };

  assert.equal(overlapArea(phoneRect, jumpRect), 0);
  assert.equal(overlapArea(phoneRect, sprintRect), 0);
  assert.equal(overlapArea(sprintRect, jumpRect), 0);
  assert.ok(phoneRect.y - (jumpRect.y + jumpRect.height) >= 8);
  assert.ok(jumpRect.x - (sprintRect.x + sprintRect.width) >= 8);
});

test('WP-U2: styles.css hides #touch-sprint on touch, stacks #touch-actions cleanly above #phone-toggle, and docks #street-life-bar compactly at bottom-right', () => {
  const r13Section = css.slice(css.indexOf('/* === R13 WP-C:'));
  assert.match(r13Section, /\[data-touch\]\s+#touch-sprint\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(r13Section, /\[data-touch\]\s+#touch-actions\s*\{[\s\S]*?flex-direction:\s*column;[\s\S]*?align-items:\s*flex-end;/);
  assert.match(
    r13Section,
    /\[data-touch\]\s+#street-life-bar\s*\{[^}]*left:\s*auto;[^}]*right:\s*12px;[^}]*transform:\s*none;[^}]*max-width:\s*min\(calc\(100vw\s+-\s+138px\),\s*280px\);/,
  );
});

test('styles.css enforces creator/taxi bottom clearance, economy modal bleed-through blocking, and strict toast hidden state', () => {
  const r13Section = css.slice(css.indexOf('/* === R13 WP-C:'));
  // Creator graffiti bottom row clears Next button
  assert.match(r13Section, /#character-options\s*\{[\s\S]*?padding-bottom:\s*24px;/);
  assert.match(r13Section, /#character-editor\s+\.character-actions\s*\{[\s\S]*?z-index:\s*3;/);
  // Taxi app bottom button clears footer & Home bar
  assert.match(r13Section, /#smartphone-shell\s+#phone-app-content\s*\{[\s\S]*?padding-bottom:\s*calc\(48px/);
  assert.match(r13Section, /#phone-app-content\s+\[data-taxi-extra\]\s+button:last-child\s*\{[\s\S]*?margin-bottom:/);
  // Inventory/shop modal layer isolation
  assert.match(r13Section, /body:has\(:is\(#inventory-panel,\s*#shop-panel\):not\(\[hidden\]\)\)[\s\S]*?pointer-events:\s*none\s*!important;/);
  assert.match(r13Section, /:is\(#inventory-panel,\s*#shop-panel\):not\(\[hidden\]\)\s*\{[\s\S]*?z-index:\s*65;/);
  // Toast hidden state strictly invisible & non-interactive
  assert.match(
    r13Section,
    /#toast:empty,\s*#toast:not\(\.show\),\s*#toast\[hidden\]\s*\{[\s\S]*?visibility:\s*hidden\s*!important;[\s\S]*?opacity:\s*0\s*!important;[\s\S]*?pointer-events:\s*none\s*!important;/
  );
});

test('metro badges: M5 and M7 near minimap top-left corner avoid overlap and stay in bounds', () => {
  const exits = [
    { id: '5', x: 14, z: 12 },
    { id: '7', x: 38, z: 14 },
  ];
  const markers = layoutMetroMarkers(exits, {
    project: (x, z) => [x, z],
    width: 80,
    height: 80,
  });
  assert.ok(markers.length >= 1);
  assert.deepEqual(markers.flatMap(m => m.exitIds).sort(), ['5', '7']);
  assertMarkersClean(markers, { width: 80, height: 80, minGap: 2 });
});

test('metro badges: dual "2 个地铁口" clusters in tight top-left minimap avoid overlap or auto-merge cleanly', () => {
  const exits = [
    { id: '1', x: 12, z: 10 },
    { id: '2', x: 20, z: 14 },
    { id: '5', x: 52, z: 12 },
    { id: '7', x: 60, z: 16 },
  ];
  // 80x80 mobile minimap: two "2 个地铁口" badges (~76px wide each) cannot sit side-by-side at top-left
  const compact = layoutMetroMarkers(exits, {
    project: (x, z) => [x, z],
    width: 80,
    height: 80,
    locale: 'zh',
  });
  assert.ok(compact.length >= 1);
  assert.deepEqual(compact.flatMap(m => m.exitIds).sort(), ['1', '2', '5', '7']);
  assertMarkersClean(compact, { width: 80, height: 80, minGap: 2 });

  // 156x156 desktop minimap: both clusters can either separate with >= 2px gap or merge cleanly
  const desktop = layoutMetroMarkers(exits, {
    project: (x, z) => [x, z],
    width: 156,
    height: 156,
    locale: 'zh',
  });
  assert.deepEqual(desktop.flatMap(m => m.exitIds).sort(), ['1', '2', '5', '7']);
  assertMarkersClean(desktop, { width: 156, height: 156, minGap: 2 });
});

test('metro badges: long Chinese labels measure full CJK width and never clip or overlap', () => {
  const exits = [
    { id: '1', x: 18, z: 16 },
    { id: '2', x: 24, z: 18 },
    { id: '4', x: 70, z: 18 },
    { id: '8', x: 76, z: 22 },
  ];
  const markers = layoutMetroMarkers(exits, {
    project: (x, z) => [x, z],
    width: 180,
    height: 120,
    locale: 'zh',
    formatClusterLabel: count => formatMetroClusterLabel(count, 'zh', { totalExits: 6 }),
  });
  assert.ok(markers.length >= 1);
  assert.deepEqual(markers.flatMap(m => m.exitIds).sort(), ['1', '2', '4', '8']);
  for (const m of markers) {
    assert.ok(m.rect.width >= 100, `Expected wide CJK badge rect for "${m.label}", got ${m.rect.width}`);
  }
  assertMarkersClean(markers, { width: 180, height: 120, minGap: 2 });
});
