import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const start = css.indexOf('/* v0.9.1 WP-B');
const polish = css.slice(start);
const portrait = polish.slice(polish.indexOf('@media (max-width: 700px) and (orientation: portrait)'));

test('地图只在竖屏展开列表时压缩，详情、聚类、收起沿用原布局', () => {
  assert.ok(start > css.indexOf('/* === R14 WP-D:'));
  assert.match(portrait, /:has\(\.map-sidebar\[data-sheet-collapsed="false"\] #poi-detail\[hidden\]\):has\(#map-cluster-picker\[hidden\]\) \.map-view\s*\{[^}]*flex: 0 0 31%;[^}]*min-height: 214px;/);
  assert.match(portrait, /\.map-sidebar\[data-sheet-collapsed="false"\] \.map-sidebar-body:has\(#poi-detail\[hidden\]\):has\(#map-cluster-picker\[hidden\]\)\s*\{[^}]*display: grid;[^}]*minmax\(96px, 1fr\)[^}]*overflow-y: auto;/);
  assert.match(portrait, /#district-filter\s*\{[^}]*grid-area: 1 \/ 2;/);
  assert.match(portrait, /\.map-cat-chip,\s*#map-panel #poi-list \.poi-row\s*\{[^}]*min-height: 44px;[^}]*padding-block: 6px;/);
});

test('画布内裁切长标签，不裁切整个侧栏', () => {
  assert.match(polish, /#map-panel \.map-view\s*\{\s*overflow: hidden;/);
  assert.doesNotMatch(polish, /#map-panel\s*\{[^}]*overflow: hidden/);
});

test('加载文案禁止选中，重试按钮保留点击能力', () => {
  assert.match(polish, /#loading,\s*#loading \*\s*\{[^}]*-webkit-user-select: none;[^}]*user-select: none;/);
  assert.doesNotMatch(polish, /pointer-events:\s*none/);
});

test('桌面手机底边避让署名，触控全屏不受影响', () => {
  assert.match(polish, /@media \(min-width: 721px\)\s*\{\s*body:not\(\[data-touch\]\) #smartphone-shell\s*\{\s*bottom: max\(24px, env\(safe-area-inset-bottom, 0px\)\);/);
});

test('工坊覆盖旧留白及隐藏标题规则，仅身材页增加竖屏抽屉高度', () => {
  assert.ok(start > css.lastIndexOf('scroll-padding-bottom: 36px;'));
  assert.match(polish, /#character-options\s*\{[^}]*min-height: 0;[^}]*padding-bottom: (calc\(56px \+ env\(safe-area-inset-bottom, 0px\)\));\s*scroll-padding-bottom: \1;/);
  assert.match(polish, /#character-panel-body \.workshop-colors > p:not\(\.is-locked\)\s*\{[^}]*position: static;[^}]*clip-path: none;/);
  assert.match(portrait, /#character-editor\[data-step="shape"\]:has\(#character-panel-body:not\(\[hidden\]\)\)\s*\{\s*--stage-bottom: 52dvh;/);
});

test('窄屏茶铺标题与余额分行，点单卡杯型控件可换行', () => {
  assert.match(polish, /@media \(max-width: 700px\)\s*\{\s*#shop-panel \.economy-header-meta\s*\{[^}]*min-width: 0;[^}]*flex-wrap: wrap;/);
  assert.match(polish, /\.economy-header-meta > div\s*\{[^}]*flex: 0 0 auto;[^}]*max-width: 100%;/);
  assert.match(polish, /\.economy-balance-pill\s*\{[^}]*flex-shrink: 0;/);
  assert.match(polish, /\[data-tea-anchor\] \.v7-order-card-head\s*\{\s*flex-wrap: wrap;/);
});
