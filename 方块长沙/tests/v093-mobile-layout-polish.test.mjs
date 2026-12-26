import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const start = css.indexOf('/* v0.9.3 WP-C');
const polish = css.slice(start);
const mobile = polish.slice(polish.indexOf('@media (max-width: 700px) {'));

function rule(selector) {
  const block = mobile.split(selector + ' {')[1]?.split('}')[0];
  assert.ok(block, selector);
  return block;
}

test('工坊仅在竖屏身材页增加可见高度，矮屏保留原预览空间', () => {
  assert.ok(start > css.indexOf('/* v0.9.1 WP-B'));
  assert.match(polish, /@media \(max-width: 700px\) and \(orientation: portrait\) and \(min-height: 640px\)\s*\{\s*#character-editor\[data-step="shape"\]:has\(#character-panel-body:not\(\[hidden\]\)\)\s*\{\s*--stage-bottom: calc\(52dvh \+ 36px\);/);
  assert.doesNotMatch(mobile, /--stage-bottom/);
});

test('移动导航卡按内容增高，距离可以换行并独立滚动，双按钮能同排', () => {
  const card = rule('#route-card:not([hidden])');
  assert.match(card, /height: auto;/);
  assert.match(card, /max-height: clamp\(144px, 32dvh, 220px\);/);
  const distance = rule('#route-card:not([hidden]) #route-distance');
  assert.match(distance, /min-height: 0;/);
  assert.match(distance, /white-space: normal;/);
  assert.match(distance, /overflow-wrap: anywhere;/);
  assert.match(distance, /overflow-y: auto;/);
  assert.match(rule('#route-card #auto-walk'), /width: auto;/);
  assert.match(rule('#route-card .route-card-actions > button'), /min-height: 40px;/);
});

test('地图详情先排可滚动正文，再排操作区，列表可收缩', () => {
  const detail = rule('#map-panel .map-sidebar-scroll > #poi-detail:not([hidden])');
  assert.match(detail, /display: grid;\s*grid-template-rows: minmax\(0, 1fr\) auto;/);
  assert.match(rule('#map-panel .map-sidebar-scroll:has(#poi-detail:not([hidden])) > #poi-list'), /min-height: 0;/);
  assert.match(rule('#poi-detail .poi-detail-body'), /grid-row: 1;\s*min-height: 0;\s*overflow-y: auto;/);
  assert.match(rule('#poi-detail .poi-detail-actions'), /grid-row: 2;[^}]*overflow-y: auto;/);
  assert.doesNotMatch(mobile, /position:\s*sticky/);
});

test('单屏打车乘客页在 Home 上方留出滚动边界，价格卡不收缩', () => {
  const content = '#smartphone-shell:not([data-phone-split]) #phone-app-content';
  const passenger = content + ' > section:not([hidden])';
  const scroll = rule(content + ':has(> section:not([hidden]) > [data-taxi-sheet])');
  assert.match(scroll, /min-height: 0;\s*overflow-y: auto;/);
  assert.match(scroll, /margin-bottom: 8px;/);
  assert.match(scroll, /scroll-padding-bottom: 8px;/);
  assert.match(rule(passenger + ':has(> [data-taxi-sheet])'), /min-height: 0;/);
  assert.match(rule(passenger + ' > [data-taxi-sheet] > .v7-mobility-taxi'), /flex-shrink: 0;/);
});
