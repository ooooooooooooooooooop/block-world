import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HUD_ENTRY_MAP,
  DEMOTE_PHOTO_ENTRIES,
  applyHudEntryMap,
  demotePhotoEntries,
  resolveEntryElement,
} from '../src/hud-entry-map.mjs';
import {
  FORBIDDEN_SUMMARY_TERMS,
  placeBasisCopy,
  renderBasisDisclosure,
  sanitizeSourceHref,
} from '../src/place-basis-copy.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const readLayer = name => {
  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(join(ROOT, `styles-v7/${name}.css`), 'utf8');
};

function createFakeElement(tagName, { id = '', phoneApp = '' } = {}) {
  const attrs = new Map();
  if (id) attrs.set('id', id);
  if (phoneApp) attrs.set('data-phone-app', phoneApp);
  const children = [];
  let text = '';
  let innerHtmlWrites = 0;

  const el = {
    tagName: tagName.toUpperCase(),
    id,
    className: '',
    hidden: false,
    disabled: false,
    parentNode: null,
    children,
    setAttribute(k, v) {
      attrs.set(String(k), String(v));
    },
    getAttribute(k) {
      return attrs.has(String(k)) ? attrs.get(String(k)) : null;
    },
    hasAttribute(k) {
      return attrs.has(String(k));
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {
      throw new Error('DOM removal is forbidden by WP-B5');
    },
    get textContent() {
      return text + children.map(c => c.textContent).join('');
    },
    set textContent(v) {
      text = String(v);
    },
    get innerHTML() {
      return '';
    },
    set innerHTML(_v) {
      innerHtmlWrites += 1;
      throw new Error('innerHTML write is forbidden; use textContent');
    },
    get _innerHtmlWrites() {
      return innerHtmlWrites;
    },
  };
  return el;
}

function createFakeDocument(refs) {
  const root = createFakeElement('body');
  const byId = new Map();
  const byPhoneApp = new Map();

  for (const ref of refs) {
    if (ref.startsWith('#')) {
      const id = ref.slice(1);
      if (!byId.has(id)) {
        const el = createFakeElement('button', { id });
        root.appendChild(el);
        byId.set(id, el);
      }
    } else if (ref.startsWith('phone:')) {
      const app = ref.slice('phone:'.length);
      if (!byPhoneApp.has(app)) {
        const el = createFakeElement('button', { phoneApp: app });
        root.appendChild(el);
        byPhoneApp.set(app, el);
      }
    }
  }

  return {
    body: root,
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelector(selector) {
      if (selector.startsWith('#')) return byId.get(selector.slice(1)) ?? null;
      const m = selector.match(/^\[data-phone-app="([^"]+)"\]$/);
      if (m) return byPhoneApp.get(m[1]) ?? null;
      return null;
    },
    createElement(tag) {
      return createFakeElement(tag);
    },
  };
}

test('HUD_ENTRY_MAP has unique primary per feature and all refs exist in index.html', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const features = Object.keys(HUD_ENTRY_MAP);
  for (const required of ['wallet', 'bag', 'map', 'settings']) {
    assert.ok(features.includes(required), `missing feature ${required}`);
  }

  const primaries = new Set();
  for (const [feature, spec] of Object.entries(HUD_ENTRY_MAP)) {
    assert.equal(typeof spec.primary, 'string', `${feature}.primary must be string`);
    assert.ok(spec.primary.length > 0, `${feature}.primary must be non-empty`);
    assert.ok(!primaries.has(spec.primary), `duplicate primary ${spec.primary}`);
    primaries.add(spec.primary);
    assert.equal(typeof spec.rationale, 'string', `${feature}.rationale must be string`);
    assert.ok(spec.rationale.length > 0, `${feature}.rationale must be non-empty`);

    const allRefs = [spec.primary, ...(spec.secondary ?? []), ...(spec.remove ?? [])];
    for (const ref of allRefs) {
      if (ref.startsWith('#')) {
        assert.ok(html.includes(`id="${ref.slice(1)}"`), `index.html missing ${ref}`);
      } else if (ref.startsWith('phone:')) {
        assert.ok(
          html.includes(`data-phone-app="${ref.slice('phone:'.length)}"`),
          `index.html missing ${ref}`,
        );
      }
    }
  }

  assert.ok(DEMOTE_PHOTO_ENTRIES.includes('#npc-photo'));
  assert.ok(DEMOTE_PHOTO_ENTRIES.includes('#save-route-postcard'));
  for (const ref of DEMOTE_PHOTO_ENTRIES) {
    assert.ok(ref.startsWith('#'));
    assert.ok(html.includes(`id="${ref.slice(1)}"`), `index.html missing photo entry ${ref}`);
  }
});

test('applyHudEntryMap hides duplicates without removing DOM nodes and demotes photo entries without hiding', () => {
  const allRefs = [
    ...Object.values(HUD_ENTRY_MAP).flatMap(s => [s.primary, ...s.secondary, ...s.remove]),
    ...DEMOTE_PHOTO_ENTRIES,
  ];
  const doc = createFakeDocument(allRefs);
  const initialCount = doc.body.children.length;

  const result = applyHudEntryMap(doc);

  assert.equal(doc.body.children.length, initialCount, 'must never remove DOM nodes');
  assert.deepEqual(result.hidden, ['#wallet-button', '#map-button']);
  assert.ok(result.kept.includes('#hud-balance'));
  assert.ok(result.kept.includes('#minimap-button'));
  assert.ok(result.kept.includes('#inventory-button'));
  assert.ok(result.kept.includes('#settings-button'));
  assert.ok(result.kept.includes('phone:wallet'));

  for (const ref of result.hidden) {
    const el = resolveEntryElement(doc, ref);
    assert.equal(el.hidden, true);
    assert.equal(el.getAttribute('aria-hidden'), 'true');
    assert.equal(el.getAttribute('data-v7-demoted'), 'hidden');
    assert.equal(el.parentNode, doc.body);
  }

  for (const ref of DEMOTE_PHOTO_ENTRIES) {
    const el = resolveEntryElement(doc, ref);
    assert.equal(el.getAttribute('data-v7-demoted'), 'secondary');
    assert.equal(el.hidden, false, `${ref} functionality must remain visible`);
    assert.equal(el.getAttribute('aria-hidden'), null);
    assert.equal(el.disabled, false);
  }

  const standalone = demotePhotoEntries(doc, ['#npc-photo', '#missing-id']);
  assert.deepEqual(standalone, ['#npc-photo']);
});

test('placeBasisCopy rewrites jargon for all 4 core inputs while preserving honesty disclosure and sourceHref', () => {
  const cases = [
    {
      name: 'metro-exit wgs84',
      input: { kind: 'metro-exit', wgs84: true, estimated: false, source: 'https://example.org/metro-1' },
      expectedHref: 'https://example.org/metro-1',
    },
    {
      name: 'metro-exit estimated',
      input: { kind: 'metro-exit', wgs84: false, estimated: true, source: 'https://example.org/metro-2' },
      expectedHref: 'https://example.org/metro-2',
    },
    {
      name: 'foyer estimated',
      input: { kind: 'foyer', wgs84: false, estimated: true, source: './data/sources.json' },
      expectedHref: './data/sources.json',
    },
    {
      name: 'scenic estimated',
      input: { kind: 'scenic', wgs84: false, estimated: true, source: 'https://whhlyt.hunan.gov.cn/' },
      expectedHref: 'https://whhlyt.hunan.gov.cn/',
    },
    {
      name: 'scenic non-estimated',
      input: { kind: 'scenic', wgs84: false, estimated: false },
      expectedHref: '',
    },
  ];

  const zh = v => (typeof v === 'string' ? v : v.zh);
  const en = v => (typeof v === 'string' ? v : v.en);

  for (const c of cases) {
    const out = placeBasisCopy(c.input, { localizedText: zh });
    assert.ok(out.summary.length > 0, `${c.name} summary non-empty`);
    for (const term of FORBIDDEN_SUMMARY_TERMS) {
      assert.ok(!out.summary.includes(term), `${c.name} summary must not include "${term}"`);
    }
    assert.match(out.detail, /未|推算/, `${c.name} detail must keep honesty disclosure`);
    assert.equal(out.sourceHref, c.expectedHref, `${c.name} sourceHref passthrough`);

    const outEn = placeBasisCopy(c.input, { localizedText: en });
    assert.ok(outEn.summary.length > 0 && outEn.detail.length > 0);
    assert.notEqual(outEn.summary, out.summary);
  }

  assert.equal(sanitizeSourceHref('javascript:alert(1)'), '');
  assert.equal(sanitizeSourceHref('https://www.openstreetmap.org/copyright'), 'https://www.openstreetmap.org/copyright');
});

test('renderBasisDisclosure builds accessible <details> via textContent with rel=noreferrer link', () => {
  const doc = createFakeDocument([]);
  const copy = placeBasisCopy(
    { kind: 'metro-exit', wgs84: true, estimated: false, source: 'https://example.org/src' },
    { localizedText: v => (typeof v === 'string' ? v : v.zh) },
  );

  const el = renderBasisDisclosure(doc, copy);
  assert.equal(el.tagName, 'DETAILS');
  assert.equal(el.className, 'v7-basis');
  assert.equal(el.children[0].tagName, 'SUMMARY');
  assert.equal(el.children[0].textContent, 'ⓘ 位置说明');

  const body = el.children[1];
  const link = body.children.flatMap(n => n.children).find(n => n.tagName === 'A');
  assert.ok(link, 'must render source link when sourceHref is present');
  assert.equal(link.getAttribute('href'), 'https://example.org/src');
  assert.equal(link.getAttribute('rel'), 'noreferrer');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(link.textContent, '资料来源');

  const xssCopy = {
    summary: '<img src=x onerror=alert(1)>',
    detail: '<script>alert(1)</script>尚未测量',
    sourceHref: 'javascript:alert(1)',
  };
  const xssEl = renderBasisDisclosure(doc, xssCopy);
  assert.equal(xssEl._innerHtmlWrites, 0);
  const xssLink = xssEl.children[1].children.flatMap(n => n.children).find(n => n.tagName === 'A');
  assert.equal(xssLink, undefined, 'unsafe javascript: href must not render <a>');
  assert.ok(xssEl.textContent.includes('<img src=x onerror=alert(1)>'));
});

test('entry-basis CSS layer and JS modules comply with Wave 7A K4/G3 contracts', () => {
  const css = readLayer('entry-basis');
  assert.match(css, /\.v7-basis\b/);
  assert.match(css, /\[data-v7-demoted="secondary"\]/);
  assert.match(css, /var\(--v7-/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /\[data-touch\]/);
  assert.match(css, /min-height:\s*44px/);
  assert.ok(!css.includes('!important'), 'entry-basis.css must not use !important');

  for (const rel of ['src/hud-entry-map.mjs', 'src/place-basis-copy.mjs']) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    assert.ok(!src.includes('requestAnimationFrame'), `${rel} must not contain requestAnimationFrame`);
    assert.ok(!src.includes('PointLight'), `${rel} must not contain PointLight`);
    assert.ok(!src.includes('isArtBenchContext'), `${rel} must not contain isArtBenchContext`);
  }
});
