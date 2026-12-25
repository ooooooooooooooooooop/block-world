import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

function extractMediaBlocks(source, mediaHeaderPattern) {
  const blocks = [];
  const regex = new RegExp(mediaHeaderPattern.source, mediaHeaderPattern.flags.includes('g') ? mediaHeaderPattern.flags : `${mediaHeaderPattern.flags}g`);
  let match;
  while ((match = regex.exec(source)) !== null) {
    const braceStart = source.indexOf('{', match.index);
    if (braceStart === -1) continue;
    let depth = 0;
    let end = -1;
    for (let i = braceStart; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end !== -1) {
      blocks.push({
        index: match.index,
        header: match[0],
        body: source.slice(braceStart + 1, end),
      });
    }
  }
  return blocks;
}

test('CSS 括号配对完整，无语法破坏', () => {
  const openCount = (css.match(/\{/g) || []).length;
  const closeCount = (css.match(/\}/g) || []).length;
  assert.equal(openCount, closeCount, 'styles.css 花括号数量必须完全匹配');
});

test('1. 桌面 1280×720 不再误触发 max-height:720px 断点，#route-card 不与右下角手机按钮碰撞', () => {
  assert.doesNotMatch(
    css,
    /@media\s*\(\s*max-height\s*:\s*720px\s*\)/,
    '不得保留 @media (max-height: 720px)，避免 1280×720 桌面端误把 #route-card 挪到右下角',
  );
  const shortHeightMatch = css.match(/@media\s*\(\s*max-height\s*:\s*(\d+)px\s*\)\s*\{\s*#route-card\s*\{[^}]*right\s*:\s*12px/);
  assert.ok(shortHeightMatch, '仍应保留低矮视口下的 #route-card 断点规则');
  const breakpointPx = Number(shortHeightMatch[1]);
  assert.ok(breakpointPx < 720 && breakpointPx >= 640, `低矮视口断点应严格小于 720px，当前为 ${breakpointPx}px`);
  assert.match(
    css,
    /#route-card\{[^}]*left:18px;bottom:91px/,
    '标准桌面端 1280×720 下 #route-card 应保持在左下角 (left:18px;bottom:91px)，避开右下角 #phone-toggle',
  );
});

test('2. 移动端 390×844 下 #hud-currency-rate 紧凑折行且钱包胶囊不撑爆、不遮挡小地图与声音键', () => {
  const blocks = extractMediaBlocks(css, /@media\s*\(\s*max-width\s*:\s*520px\s*\)/);
  assert.ok(blocks.length >= 1, '应存在 @media (max-width: 520px) 窄屏规则块');
  const mobileBlock = blocks.at(-1).body;

  assert.match(
    mobileBlock,
    /body\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\)\s+#hud-balance\s*\{[^}]*flex-wrap\s*:\s*wrap[^}]*max-width\s*:\s*calc\([^;]*clamp\(102px,\s*12vw,\s*148px\)[^;]*\)[^}]*white-space\s*:\s*normal/s,
    '窄屏 #hud-balance 需以同等选择器优先级开启 flex-wrap、white-space: normal 与预留小地图宽度的 max-width',
  );
  assert.match(
    mobileBlock,
    /#hud-balance\s+\.hud-currency-rate[\s\S]*?#hud-balance\s+#hud-currency-rate\s*\{[^}]*flex\s*:\s*1\s+0\s+100%[^}]*border-inline-start\s*:\s*0[^}]*white-space\s*:\s*normal[^}]*overflow-wrap\s*:\s*anywhere/s,
    '窄屏 #hud-currency-rate 必须独立折行、去左侧分割线并允许紧凑换行，防止横向撑爆钱包胶囊',
  );
  assert.match(
    mobileBlock,
    /body\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\)\s+#hud-sound-button\s*\{[^}]*top\s*:\s*calc\([^;]*\+\s*48px\)/s,
    '窄屏钱包胶囊折行后，#hud-sound-button 需同步下移保持垂直间距',
  );
});

test('3. 移动端 390×844 下 #target-bearing 避让左上小地图 100米比例尺与指北元素，并位于声音键与路线卡之间', () => {
  const legacyTouchIndex = css.indexOf('[data-touch] #target-bearing {');
  assert.ok(legacyTouchIndex !== -1, '应定位到历史 [data-touch] #target-bearing 规则');

  const wideTouchOverrideIndex = css.lastIndexOf('[data-touch] #target-bearing {');
  assert.ok(
    wideTouchOverrideIndex > legacyTouchIndex,
    '文件末尾应覆写历史 [data-touch] #target-bearing，避免触屏宽屏下仍压住左上小地图',
  );

  const mobile700Blocks = extractMediaBlocks(css, /@media\s*\(\s*max-width\s*:\s*700px\s*\)/);
  const targetBlock = mobile700Blocks.findLast(
    b => b.index > legacyTouchIndex && /#target-bearing\s*,\s*\[data-touch\]\s+#target-bearing/.test(b.body),
  );
  assert.ok(targetBlock, '在历史规则之后必须存在 @media (max-width: 700px) 的 #target-bearing / [data-touch] #target-bearing 覆写');

  const ruleMatch = targetBlock.body.match(/#target-bearing\s*,\s*\[data-touch\]\s+#target-bearing\s*\{([^}]*)\}/s);
  assert.ok(ruleMatch, '应能提取窄屏 #target-bearing 声明块');
  const decl = ruleMatch[1];

  assert.match(decl, /left\s*:\s*auto/, '窄屏 #target-bearing 必须解除 left 定位，避开左上角小地图与 100米比例尺');
  assert.match(decl, /right\s*:\s*max\(12px,\s*env\(safe-area-inset-right,\s*0px\)\)/, '窄屏 #target-bearing 应锚定右上安全区');
  assert.match(decl, /max-width\s*:\s*calc\([^;]*clamp\(102px,\s*12vw,\s*148px\)[^;]*\)/, '窄屏 #target-bearing 宽度上限必须扣除左上小地图宽度');

  const topOffsetMatch = decl.match(/top\s*:\s*calc\([^;]*\+\s*(\d+)px\)/);
  assert.ok(topOffsetMatch, '窄屏 #target-bearing 应以安全区顶部偏移定位');
  const topOffset = Number(topOffsetMatch[1]);
  assert.ok(
    topOffset >= 94 && topOffset <= 112,
    `窄屏 #target-bearing 顶部偏移 (${topOffset}px) 应位于 #hud-sound-button 下方且位于 #route-card (+138px) 上方`,
  );
  assert.match(decl, /text-overflow\s*:\s*ellipsis/, '窄屏 #target-bearing 超长文本应单行截断，防止撑高后撞到 #route-card');
});

test('4. 移动端窄屏 #hud-currency-rate 可读字号不小于 11px 且避免折行挤压', () => {
  const blocks = extractMediaBlocks(css, /@media\s*\(\s*max-width\s*:\s*520px\s*\)/);
  assert.ok(blocks.length >= 1, '应存在 @media (max-width: 520px) 窄屏规则块');
  const mobileBlock = blocks.at(-1).body;
  const rule = mobileBlock.match(/#hud-balance\s+#hud-currency-rate\s*\{([^}]*)\}/s);
  assert.ok(rule, '窄屏 #hud-currency-rate 应有独立规则块');
  const fontSize = rule[1].match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/);
  assert.ok(fontSize, '#hud-currency-rate 必须声明 px 字号');
  assert.ok(Number(fontSize[1]) >= 11, `窄屏 #hud-currency-rate 字号应 ≥ 11px，当前为 ${fontSize[1]}px`);
});

test('5. 发现条 compact 展开时折行承载详情，折叠态首行 items 仍保持单行省略', () => {
  const expandedRule = css.match(/#street-discovery-bar\[data-layout="compact"\]:has\(\.street-discovery-detail:not\(\[hidden\]\)\)\s*\{([^}]*)\}/s);
  assert.ok(expandedRule, '应存在 compact 详情展开态的 flex-wrap: wrap 规则');
  assert.match(expandedRule[1], /flex-wrap\s*:\s*wrap/);

  const itemsRule = css.match(/#street-discovery-bar\[data-layout="compact"\]\s+\.street-discovery-items\s*\{([^}]*)\}/s);
  assert.ok(itemsRule, '应存在 compact .street-discovery-items 规则');
  assert.match(itemsRule[1], /flex-wrap\s*:\s*nowrap/);
  assert.match(itemsRule[1], /min-width\s*:\s*0/);
  assert.match(itemsRule[1], /overflow\s*:\s*hidden/);
});
