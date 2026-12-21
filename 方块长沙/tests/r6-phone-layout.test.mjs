import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { mountVehicleComparison } from '../src/economy-ui.mjs';

function makeContainer() {
  return {
    innerHTML: '',
    listeners: new Map(),
    querySelector(selector) {
      if (selector === '[data-compare-a]' || selector === '[data-compare-b]') {
        return { value: '', addEventListener() {} };
      }
      if (selector === '[data-compare-result]') return { innerHTML: '' };
      return null;
    },
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    },
  };
}

test('R6 WP1: mountVehicleComparison uses real prices, shared bike label, and shop buttons', () => {
  const container = makeContainer();
  mountVehicleComparison(container);
  const html = container.innerHTML;

  assert.doesNotMatch(html, /不可购买/);
  assert.doesNotMatch(html, /免费赠送/);

  const roadBikeCard = html.match(/<article[^>]+data-dealer-vehicle="road-bike"[\s\S]*?<\/article>/)?.[0] ?? '';
  assert.ok(roadBikeCard.includes('¥3,880'), 'road-bike should display ¥3,880');
  assert.ok(roadBikeCard.includes('¥45/天'), 'road-bike should display ¥45/天');

  const bikeCard = html.match(/<article[^>]+data-dealer-vehicle="bike"[\s\S]*?<\/article>/)?.[0] ?? '';
  assert.ok(bikeCard.includes('街边扫码按小时计费'), 'bike should display shared hourly label');
  assert.doesNotMatch(bikeCard, /仅售/);
  assert.doesNotMatch(bikeCard, /data-compare-shop=/);

  const supercarCard = html.match(/<article[^>]+data-dealer-vehicle="supercar"[\s\S]*?<\/article>/)?.[0] ?? '';
  assert.match(supercarCard, /data-compare-shop="[^"]+"/);
});

test('R6 WP1: styles.css fixes list-meta, ride-hud portrait offset, smartphone-shell centering, and glass cards', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  assert.match(css, /\.list-meta\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /#poi-nearest-toggle\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[\s\S]*?\[data-touch\]\s+\.ride-hud[\s\S]*?inset-block-start:\s*calc\(var\(--safe-top\)\s*\+\s*clamp\(102px,\s*12vw,\s*148px\)\s*\+\s*42px\)/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?#smartphone-shell[\s\S]*?left:\s*0;[\s\S]*?right:\s*0;[\s\S]*?margin-inline:\s*auto;/);
  assert.match(css, /#phone-app-content\s+\.phone-dealer-card\s*\{[\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /#phone-app-content\s+#delivery-offers\s+button\.delivery-offer-card\s*\{[\s\S]*?min-height:\s*44px/);
});

test('R6 WP1: game-hud renders structured delivery offer cards and hides distance badge when missing', async () => {
  const src = await readFile(new URL('../src/game-hud.mjs', import.meta.url), 'utf8');
  assert.match(src, /class="delivery-offer-card" data-delivery-route=/);
  assert.match(src, /class="delivery-offer-title"/);
  assert.match(src, /class="delivery-offer-reward">¥\$\{escape\(offer\.reward\)\}/);
  assert.match(src, /hasDist \? `<span class="delivery-offer-dist">/);
  assert.match(src, /data-delivery-pickup="loading"/);
  assert.match(src, /data-delivery-pickup="far"/);
  assert.match(src, /data-delivery-pickup="ready"/);
});
