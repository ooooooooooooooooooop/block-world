import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  renderChoiceChips,
  renderOrderCardShell,
  renderOrderReceipt,
} from '../src/order-sheet-ui.mjs';
import {
  MILK_TEA_SIZES,
  MILK_TEA_TOPPINGS,
} from '../src/changsha-milktea.mjs';

const readLayer = name => {
  const css = readFileSync('styles.css', 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(`styles-v7/${name}.css`, 'utf8');
};

const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[ch]));

const formatCoins = amount => `${amount} 长沙币`;

test('renderChoiceChips renders radio chips with food-field, name, value, checked and price badges', () => {
  const html = renderChoiceChips({
    field: 'size',
    legend: '杯型',
    options: Object.values(MILK_TEA_SIZES),
    selected: 'large',
    multi: false,
    t: value => value,
    escape: escapeHtml,
    formatCoins,
  });

  assert.doesNotMatch(html, /<select/i);
  assert.match(html, /^<fieldset[\s>]/);
  assert.match(html, /<legend[^>]*>杯型<\/legend>/);
  assert.match(html, /<label class="v7-chip[^"]*"><input[^>]*type="radio"[^>]*name="food-size"[^>]*data-food-field="size"[^>]*value="medium"/);
  assert.match(html, /<input[^>]*type="radio"[^>]*name="food-size"[^>]*data-food-field="size"[^>]*value="large"[^>]*checked/);
  assert.match(html, /<input[^>]*type="radio"[^>]*name="food-size"[^>]*data-food-field="size"[^>]*value="bucket"/);

  // Price badge: medium has price=0 -> omitted; large=3, bucket=7 -> shown via formatCoins
  assert.doesNotMatch(html, /0 长沙币/);
  assert.match(html, /3 长沙币/);
  assert.match(html, /7 长沙币/);
});

test('renderChoiceChips multi-select limit parity with economy-ui checks()', () => {
  const catalog = MILK_TEA_TOPPINGS;
  const picked = ['pecan', 'crystal-boba', 'brown-pearl'];
  const limit = 3;

  // Baseline checks() logic from economy-ui.mjs:451-455
  const baselinePicked = [];
  const baselineDisabled = [];
  for (const { id } of Object.values(catalog)) {
    if (picked.includes(id)) baselinePicked.push(id);
    else if (picked.length >= limit) baselineDisabled.push(id);
  }

  const html = renderChoiceChips({
    field: 'toppings',
    legend: '小料（最多三种）',
    options: Object.values(catalog),
    selected: picked,
    multi: true,
    limit,
    t: value => value,
    escape: escapeHtml,
    formatCoins,
  });

  assert.doesNotMatch(html, /<select/i);
  const inputs = [...html.matchAll(/<input\b([^>]*)>/g)].map(m => m[1]);
  assert.equal(inputs.length, Object.keys(catalog).length);

  const actualPicked = [];
  const actualDisabled = [];
  for (const attrs of inputs) {
    assert.match(attrs, /type="checkbox"/);
    assert.match(attrs, /name="food-toppings"/);
    assert.match(attrs, /data-food-field="toppings"/);
    const val = attrs.match(/value="([^"]+)"/)?.[1];
    if (/\bchecked\b/.test(attrs)) actualPicked.push(val);
    if (/\bdisabled\b/.test(attrs)) actualDisabled.push(val);
  }

  assert.deepEqual(actualPicked, baselinePicked);
  assert.deepEqual(actualDisabled, baselineDisabled);

  // Under limit: no option should be disabled
  const underHtml = renderChoiceChips({
    field: 'toppings',
    legend: '小料（最多三种）',
    options: Object.values(catalog),
    selected: ['pecan'],
    multi: true,
    limit,
    t: value => value,
    escape: escapeHtml,
    formatCoins,
  });
  assert.doesNotMatch(underHtml, /\bdisabled\b/);
});

test('escape is called on XSS payloads across chips, receipt, and card shell', () => {
  const xss = `<script>alert("xss")</script>'`;
  let escapeCalls = 0;
  const spyEscape = text => {
    escapeCalls += 1;
    return escapeHtml(text);
  };

  const chipsHtml = renderChoiceChips({
    field: xss,
    legend: xss,
    options: [{ id: xss, name: xss, price: 5, note: xss }],
    selected: xss,
    t: value => value,
    escape: spyEscape,
    formatCoins: n => `${n}<img src=x>`,
  });
  assert.ok(escapeCalls >= 5);
  assert.equal(chipsHtml.includes('<script>'), false);
  assert.equal(chipsHtml.includes('<img src=x>'), false);

  const receiptHtml = renderOrderReceipt({
    label: xss,
    amount: 18,
    t: value => value,
    escape: spyEscape,
    formatCoins: n => `${n}<script>`,
  });
  assert.equal(receiptHtml.includes('<script>'), false);
  assert.match(receiptHtml, /aria-live="polite"/);

  const cardHtml = renderOrderCardShell({
    title: xss,
    subtitle: xss,
    bodyHtml: chipsHtml + receiptHtml,
    actionsHtml: '<button type="button">下单</button>',
    cupSize: 'bucket',
    t: value => value,
    escape: spyEscape,
  });
  assert.equal(cardHtml.includes('<script>'), false);
  assert.match(cardHtml, /data-cup-size="bucket"/);
  assert.match(cardHtml, /v7-cup-medium/);
  assert.match(cardHtml, /v7-cup-large/);
  assert.match(cardHtml, /v7-cup-bucket/);
  assert.doesNotMatch(cardHtml, /<select/i);
});

test('order-sheet copy contains no pushy recommendation wording', () => {
  const src = readFileSync('src/order-sheet-ui.mjs', 'utf8');
  assert.doesNotMatch(src, /推荐|必点/);
});

test('styles-v7/order-sheet.css passes dual-source V7 style assertions', () => {
  const css = readLayer('order-sheet');
  assert.match(css, /--v7-radius-pill/);
  assert.match(css, /--v7-gold-soft/);
  assert.match(css, /--v7-gold/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /:disabled/);
  assert.match(css, /dashed/);
  assert.match(css, /tabular-nums/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.v7-cup-medium/);
  assert.match(css, /\.v7-cup-large/);
  assert.match(css, /\.v7-cup-bucket/);
  assert.doesNotMatch(css, /url\(/i);
});
