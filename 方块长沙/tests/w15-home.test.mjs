import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {bindHomeMenu} from '../src/home-menu.mjs';
import {setLocale} from '../src/i18n.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeElement(initialText = '') {
  const attrs = new Map();
  return {
    textContent: initialText,
    disabled: false,
    dataset: {},
    setAttribute(key, value) { attrs.set(key, String(value)); },
    getAttribute(key) { return attrs.get(key) ?? null; },
    querySelector() { return null; },
  };
}

test('home menu syncs .home-brand b and .home-brand-city between zh-CN and en without reload', () => {
  const brandName = makeElement('方块世界');
  const brandCity = makeElement('长沙');
  const homeTitle = makeElement('方块世界');
  const startButton = makeElement('进入世界');
  const languageToggle = makeElement('中文 / EN');
  const account = makeElement('登录');
  const byId = new Map([
    ['home-title', homeTitle],
    ['start-button', startButton],
    ['welcome-language-toggle', languageToggle],
    ['welcome-account', account],
  ]);
  const document = {
    getElementById: id => byId.get(id) ?? null,
    querySelector: selector => {
      if (selector === '.home-brand b') return brandName;
      if (selector === '.home-brand-city') return brandCity;
      return null;
    },
  };

  setLocale('zh-CN');
  const menu = bindHomeMenu({document, buildInfo: {cityDescriptors: [{id: 'changsha'}]}, showPanel: () => {}});
  assert.equal(brandName.textContent, '方块世界');
  assert.equal(brandCity.textContent, '长沙');

  setLocale('en');
  menu.locale();
  assert.equal(brandName.textContent, 'Block World');
  assert.equal(brandCity.textContent, 'Changsha');
  assert.equal(homeTitle.textContent, 'Block World');

  setLocale('zh-CN');
  menu.locale();
  assert.equal(brandName.textContent, '方块世界');
  assert.equal(brandCity.textContent, '长沙');
  assert.equal(homeTitle.textContent, '方块世界');
});

test('styles.css keeps #toast above bottom HUD action bar using --hud-action-clearance and safe area', () => {
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(css, /--hud-action-clearance\s*:\s*\d+px/);
  assert.match(css, /#toast\{bottom:calc\(var\(--hud-action-clearance,\s*\d+px\)\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)\}/);
  assert.doesNotMatch(css, /#toast\{bottom:147px\}/);
});

test('browser-scooter.mjs targets #delivery-offers [data-delivery-route] instead of #delivery-toggle', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tests/browser-scooter.mjs'), 'utf8');
  assert.doesNotMatch(src, /#delivery-toggle/);
  assert.match(src, /#delivery-offers \[data-delivery-route\]/);
});

test('browser-pwa.mjs separates welcome boot ready from post-entry standing support', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tests/browser-pwa.mjs'), 'utf8');
  assert.match(src, /const world = async \(\{expectEntered = false\} = \{\}\) =>/);
  assert.match(src, /await assertStandingSupport\(\);/);
});
