import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const v095Start = css.indexOf('/* v0.9.5 WP-C');
const v095 = v095Start >= 0 ? css.slice(v095Start) : '';

function extractBlock(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's'));
  assert.ok(match, `Missing CSS rule block for ${selector}`);
  return match[1];
}

test('v0.9.5 WP-C section appends after v0.9.3 and balances all CSS braces', () => {
  assert.ok(v095Start > css.indexOf('/* v0.9.3 WP-C'), 'v0.9.5 WP-C section must appear after v0.9.3 WP-C');
  assert.ok(v095Start > css.lastIndexOf('#topbar #world-time {') || v095.includes('#topbar #world-time {'));

  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (const brace of stripped.match(/[{}]/g) ?? []) {
    depth += brace === '{' ? 1 : -1;
    assert.ok(depth >= 0, 'Unexpected closing brace in styles.css');
  }
  assert.equal(depth, 0, 'Unbalanced braces in styles.css');
});

test('P1 mobile/narrow #topbar #world-time wraps full time-phase and weather without ellipsis or topbar widening', () => {
  const touchWorldTime = extractBlock(v095, '[data-touch] #topbar #world-time');
  const mobileMediaMatch = v095.match(/@media\s*\(max-width:\s*700px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileMediaMatch, 'Missing @media (max-width: 700px) block in v0.9.5 WP-C');
  const mobileWorldTime = extractBlock(mobileMediaMatch[1], '#topbar #world-time');

  for (const [label, block] of [
    ['[data-touch] #topbar #world-time', touchWorldTime],
    ['@media (max-width: 700px) #topbar #world-time', mobileWorldTime],
  ]) {
    assert.match(block, /white-space:\s*normal;/, `${label} must allow wrapping`);
    assert.match(block, /overflow:\s*visible;/, `${label} must not clip text`);
    assert.match(block, /text-overflow:\s*clip;/, `${label} must disable ellipsis`);
    assert.match(block, /height:\s*auto;/, `${label} must grow vertically to fit wrapped lines`);
    assert.match(block, /line-height:\s*1\.25;/, `${label} must keep compact line-height 1.25`);
  }

  // Topbar width lock remains untouched so wrapped world-time stays inside top-left column and clears right HUD buttons
  assert.doesNotMatch(v095, /#topbar\s*\{[^}]*width:/s, 'v0.9.5 must not widen #topbar into right HUD buttons');
});

test('P2 desktop #r13-keys lifts 620px cap, allows natural wrapping without shrinking font, and preserves R14 locks', () => {
  const keysBlock = extractBlock(v095, '#r13-keys');
  const maxWidthMatch = keysBlock.match(/max-width:\s*min\((\d+)px,\s*calc\(100vw\s*-\s*32px\)\);/);
  assert.ok(maxWidthMatch, '#r13-keys must specify min(<px>, calc(100vw - 32px)) max-width');
  assert.ok(Number(maxWidthMatch[1]) >= 800, `Desktop #r13-keys max-width should be >= 800px, got ${maxWidthMatch[1]}px`);
  assert.match(keysBlock, /white-space:\s*normal;/);
  assert.match(keysBlock, /overflow:\s*visible;/);
  assert.match(keysBlock, /text-overflow:\s*clip;/);
  assert.doesNotMatch(keysBlock, /font-size:/, 'Must not work around truncation by shrinking font-size');

  // Earlier R14 WP-D mutual-exclusion lock remains intact
  const r14Section = css.slice(css.indexOf('/* === R14 WP-D:'), v095Start);
  assert.match(r14Section, /#r13-keys\s*\{[^}]*bottom:\s*88px;/s);
  assert.match(
    r14Section,
    /body:has\(#r13-keys:not\(\[hidden\]\):not\(:empty\)\)\s*#npc-hint,\s*body:has\(#r13-keys:not\(\[hidden\]\):not\(:empty\)\)\s*#street-life-bar\s*\{[^}]*bottom:\s*136px;/s,
  );
});
