import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrastRatio, meetsWcag } from '../src/hud-motion-a11y.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const readLayer = (name) => {
  const css = readFileSync(resolve(ROOT, 'styles.css'), 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(resolve(ROOT, `styles-v7/${name}.css`), 'utf8');
};

const K4_TOKENS = [
  '--v7-surface-0',
  '--v7-surface-1',
  '--v7-surface-2',
  '--v7-line',
  '--v7-line-strong',
  '--v7-ink',
  '--v7-ink-muted',
  '--v7-gold',
  '--v7-gold-soft',
  '--v7-jade',
  '--v7-cinnabar',
  '--v7-focus',
  '--v7-radius-s',
  '--v7-radius-m',
  '--v7-radius-l',
  '--v7-radius-pill',
  '--v7-blur',
  '--v7-shadow-1',
  '--v7-shadow-2',
  '--v7-dur-fast',
  '--v7-dur-med',
  '--v7-ease-out',
  '--v7-space-1',
  '--v7-space-2',
  '--v7-space-3',
  '--v7-space-4',
  '--v7-space-5',
  '--v7-space-6',
  '--v7-font-num',
];

function extractRootTokens(css) {
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  assert.ok(rootMatch, ':root block must exist');
  const tokens = new Map();
  const re = /(--v7-[a-z0-9-]+)\s*:\s*([^;]+);/g;
  let m;
  while ((m = re.exec(rootMatch[1])) !== null) {
    tokens.set(m[1], m[2].trim());
  }
  return tokens;
}

test('WP-B1: K4 all frozen design tokens are defined in :root', () => {
  const css = readLayer('tokens-shell');
  const tokens = extractRootTokens(css);
  for (const name of K4_TOKENS) {
    assert.ok(tokens.has(name), `Missing K4 token: ${name}`);
    assert.ok(tokens.get(name).length > 0, `Empty value for token: ${name}`);
  }
});

test('WP-B1: token contrast ratios meet WCAG AA against surface-0 and surface-1', () => {
  const css = readLayer('tokens-shell');
  const tokens = extractRootTokens(css);

  const surfaces = ['--v7-surface-0', '--v7-surface-1'];
  const foregrounds = ['--v7-ink', '--v7-gold', '--v7-ink-muted'];

  for (const bgKey of surfaces) {
    const bg = tokens.get(bgKey);
    for (const fgKey of foregrounds) {
      const fg = tokens.get(fgKey);
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        meetsWcag(fg, bg, { level: 'AA' }),
        `Expected ${fgKey} (${fg}) on ${bgKey} (${bg}) to meet WCAG AA (>=4.5), got ${ratio.toFixed(2)}`
      );
    }
  }
});

test('WP-B1: progressive enhancement & accessibility branches exist', () => {
  const css = readLayer('tokens-shell');
  assert.match(css, /@supports\s*\(\s*backdrop-filter\s*:/);
  assert.match(css, /@media\s*\(\s*prefers-reduced-transparency\s*:\s*reduce\s*\)/);
  assert.match(css, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  assert.match(css, /@media\s*\(\s*forced-colors\s*:\s*active\s*\)/);
  assert.match(css, /\[data-touch\][\s\S]*min-height\s*:\s*44px/);
});

test('WP-B1: shell selectors covered without legacy hard borders or excessive !important', () => {
  const css = readLayer('tokens-shell');
  const requiredSelectors = [
    '.panel',
    '.dialog',
    '.panel-header',
    '.panel-footer',
    '.collection-panel',
    '.economy-panel',
    '.economy-card',
    '.economy-section',
    '#toolbar',
    '#tools-menu',
    '#topbar',
    'button.primary',
    'button.secondary',
    'button.close',
    'fieldset',
    'legend',
    ':focus-visible',
  ];
  for (const sel of requiredSelectors) {
    assert.ok(css.includes(sel), `Expected selector ${sel} to be styled`);
  }

  assert.equal(css.includes('border:3px solid #8b9c7e'), false, 'Must not contain legacy 3px #8b9c7e border');
  assert.equal(css.includes('8px 8px'), false, 'Must not contain legacy 8px 8px hard shadow');

  const importantCount = (css.match(/!important/g) || []).length;
  assert.ok(importantCount <= 3, `Expected !important count <= 3, got ${importantCount}`);
});
