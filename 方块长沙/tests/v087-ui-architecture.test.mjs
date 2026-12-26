import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  .replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

function openingTag(id, source = html) {
  const matches = source.match(new RegExp('<[a-z][^>]*\\sid="' + id + '"[^>]*>', 'gi')) ?? [];
  assert.equal(matches.length, 1, '#' + id + ' 必须存在且唯一');
  return matches[0];
}

test('v0.8.7 保留 r17 HUD 入口及其原生控件语义', () => {
  for (const id of ['minimap-button', 'phone-toggle', 'world-time', 'hud-sound-button']) {
    assert.match(openingTag(id), /^<button\b/);
  }
  assert.match(openingTag('topbar'), /^<header\b/);
  assert.match(openingTag('street-life-bar'), /^<section\b/);
  assert.match(openingTag('hud-balance'), /^<output\b/);
});

test('声音开关保留初始状态、可读名称和 O 快捷键', () => {
  const tag = openingTag('hud-sound-button');
  assert.match(tag, /\srole="switch"/);
  assert.match(tag, /\saria-checked="false"/);
  assert.match(tag, /\saria-keyshortcuts="O"/);
  const content = html.slice(html.indexOf(tag) + tag.length).split('</button>')[0];
  assert.match(content, /<span>声音<\/span>\s*<kbd>O<\/kbd>/);
});

test('街区信息初始收起，复用节点具备内容、关闭和详情挂载点', () => {
  const tag = openingTag('street-discovery-bar');
  assert.match(tag, /\shidden(?=[\s=>])/);
  const bar = html.slice(html.indexOf(tag)).split('</aside>')[0];
  assert.match(bar, /<div\b[^>]*\sdata-street-discovery-items\b/);
  assert.match(bar, /<button\b[^>]*\sdata-street-discovery-close\b/);
  const detail = openingTag('street-discovery-detail', bar);
  assert.match(detail, /\sdata-street-discovery-detail\b/);
  assert.match(detail, /\shidden(?=[\s=>])/);
});

test('余额关联 1:1 汇率说明，视觉收起后仍有描述来源', () => {
  const tag = openingTag('hud-balance');
  assert.match(tag, /\saria-describedby="hud-currency-rate"/);
  const balance = html.slice(html.indexOf(tag)).split('</output>')[0];
  openingTag('wallet-balance', balance);
  const rate = openingTag('hud-currency-rate', balance);
  assert.match(rate, /\sdata-currency-rate="1:1"/);
  assert.ok(balance.includes(rate + '1 长沙币 = 1 元人民币</span>'));
});
