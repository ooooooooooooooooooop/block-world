import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => [selector.trim(), body.replace(/\s+/g, ' ').replace(/:\s*/g, ':')]);
const primary = 'button[aria-keyshortcuts="E"]';
const actions = '#street-life-actions:has(> ' + primary + ')';
const secondary = actions + ' > button:not([aria-keyshortcuts="E"])';

function checkRule(selector, ...declarations) {
  assert.ok(rules.some(([key, body]) =>
    key === selector && declarations.every(value => body.includes(value))),
  'Missing ' + selector + ' with ' + declarations.join(' '));
}

test('only a direct E action fixes the bar width and occupies the last row', () => {
  checkRule('#street-life-bar:where(:has(> #street-life-actions > ' + primary + '))',
    'width:320px;', 'max-width:calc(100vw - 32px);');
  checkRule('#street-life-actions', 'display:flex;', 'flex-wrap:wrap;', 'gap:4px;');
  checkRule(actions, 'gap:8px;');
  checkRule(actions + ' > ' + primary, 'order:1;', 'flex:0 0 100%;', 'box-sizing:border-box;', 'min-height:48px;');
  checkRule(secondary, 'order:0;');
  checkRule('[data-touch] ' + secondary, 'min-height:44px;');
});

test('street action buttons stay visible and CSS blocks balance', () => {
  for (const [selector, body] of rules) {
    if (/data-street-action|#street-life-actions/.test(selector) && !selector.endsWith(' kbd')) {
      assert.doesNotMatch(body, /display:none/i, selector);
    }
  }
  let depth = 0;
  for (const brace of css.match(/[{}]/g)) {
    depth += brace === '{' ? 1 : -1;
    assert.ok(depth >= 0, 'unexpected closing brace');
  }
  assert.equal(depth, 0);
});

test('shared HUD chrome, R13 touch dock, R14 clearance and v0.8.7 button styling remain', () => {
  checkRule(':is(#topbar,#toolbar,#minimap-button,#route-card,#walk-hint,#npc-hint,#compass)',
    'background:rgba(23,34,45,.88);', 'border-radius:10px;', 'box-shadow:0 3px 12px #090f1a40;');
  checkRule('[data-touch] #street-life-bar', 'left:auto;', 'right:12px;', 'transform:none;',
    'max-width:min(calc(100vw - 138px), 280px);');
  assert.match(css, /body:has\(#r13-keys:not\(\[hidden\]\):not\(:empty\)\) #street-life-bar\s*\{\s*bottom:\s*136px;/);
  checkRule('#street-life-actions button[data-street-action]', 'border:var(--hud-edge);', 'border-radius:8px;');
});
