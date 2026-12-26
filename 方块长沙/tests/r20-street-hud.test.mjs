import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STREET_DISCOVERY_TTL_MS,
  createStreetDiscoveryHud,
  formatStreetLifeModel,
  shouldSuppressStreetDiscovery,
  syncFishingHud,
} from '../src/game-hud.mjs';
import { PROGRESS_KEY, DEFAULT_LOCALE, getLocale, setLocale } from '../src/i18n.mjs';

const OFFER = Object.freeze({
  id: 'offer-near', name: '巷口跑腿', walkable: true, ready: true, distanceM: 86, rewardYuan: 4.75,
});
const FAR_OFFER = Object.freeze({
  id: 'offer-far', name: '远郊配送站', walkable: true, ready: false, distanceM: 1280, rewardYuan: 9.5,
});
const SHOP = Object.freeze({
  id: 'shop-milk', name: '街角豆浆店', distanceM: 42, item: '热豆浆', priceYuan: 3,
});

function matchesSimple(el, simple) {
  if (!el || !simple) return false;
  if (!simple.includes(':not(') && simple.includes(':not')) return false;
  let s = simple;
  if (s.includes(':not([hidden])')) {
    if (el.hidden === true) return false;
    s = s.replaceAll(':not([hidden])', '');
  }
  const notAttr = s.match(/\[([^=\]]+)="([^"]*)"\]/);
  if (notAttr) {
    const key = notAttr[1];
    const val = key.startsWith('data-') ? camelDataset(key) : key;
    if (key.startsWith('data-')) {
      if (el.dataset?.[val] !== notAttr[2]) return false;
    } else if (el.getAttribute?.(key) !== notAttr[2]) return false;
    s = s.replace(notAttr[0], '');
  }
  for (const attrMatch of s.matchAll(/\[([^\]=]+)\]/g)) {
    const key = attrMatch[1];
    if (key === 'open') {
      if (!el.open) return false;
    } else if (key.startsWith('data-')) {
      if (el.dataset?.[camelDataset(key)] === undefined) return false;
    } else if (!el.getAttribute?.(key) && el[key] === undefined) {
      return false;
    }
  }
  s = s.replace(/\[[^\]]+\]/g, '');
  const idMatch = s.match(/#([\w-]+)/);
  if (idMatch && el.id !== idMatch[1]) return false;
  s = s.replace(/#[\w-]+/g, '');
  const classes = [...s.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
  for (const cls of classes) {
    if (!el.classList.contains(cls)) return false;
  }
  s = s.replace(/\.[\w-]+/g, '');
  if (s && el.tagName !== s.toUpperCase()) return false;
  return true;
}

function camelDataset(key) {
  return key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function matchesSelector(el, selector) {
  return selector.split(',').some(part => matchesSimple(el, part.trim()));
}

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = String(tagName).toUpperCase();
    this.id = '';
    this.className = '';
    this.hidden = false;
    this.textContent = '';
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this.type = '';
    this.open = false;
    this.focusCalls = 0;
    this.classList = {
      add: (...names) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const n of names) set.add(n);
        this.className = [...set].join(' ');
      },
      remove: (...names) => {
        const drop = new Set(names);
        this.className = this.className.split(/\s+/).filter(c => c && !drop.has(c)).join(' ');
      },
      contains: name => this.className.split(/\s+/).includes(name),
    };
  }
  appendChild(node) {
    if (!node) return node;
    node.parentElement?.removeChild?.(node);
    node.parentElement = this;
    this.children.push(node);
    return node;
  }
  removeChild(node) {
    const i = this.children.indexOf(node);
    if (i >= 0) this.children.splice(i, 1);
    if (node.parentElement === this) node.parentElement = null;
    return node;
  }
  remove() {
    this.parentElement?.removeChild?.(this);
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) this.removeChild(child);
    for (const node of nodes) this.appendChild(node);
  }
  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === 'class') this.className = str;
    if (name === 'id') this.id = str;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  addEventListener(type, fn, options = {}) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    const entry = { fn, signal: options?.signal ?? null };
    this.listeners.get(type).push(entry);
    if (entry.signal?.addEventListener) {
      entry.signal.addEventListener('abort', () => {
        const list = this.listeners.get(type) ?? [];
        const idx = list.indexOf(entry);
        if (idx >= 0) list.splice(idx, 1);
      });
    }
  }
  focus() {
    this.focusCalls += 1;
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node instanceof FakeElement && matchesSelector(node, selector)) return node;
      node = node.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = node => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  click() {
    const event = { type: 'click', target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    let node = this;
    while (node) {
      for (const entry of [...(node.listeners.get('click') ?? [])]) {
        if (entry.signal?.aborted) continue;
        entry.fn(event);
      }
      node = node.parentElement;
    }
    return event;
  }
  get text() {
    return this.textContent + this.children.map(c => c.text).join('');
  }
}

class FakeDocument {
  constructor({ touch = true } = {}) {
    this.body = new FakeElement('body');
    this.documentElement = new FakeElement('html');
    this.documentElement.dataset = {};
    this.body.dataset.playMode = 'explore';
    this.body.dataset.panel = '';
    if (touch) this.body.dataset.touch = '';
    this.activeElement = this.body;
    this.body.appendChild(Object.assign(new FakeElement('div'), { id: 'ride-hud-host', className: 'ride-hud' }));
    const topbar = Object.assign(new FakeElement('header'), { id: 'topbar' });
    topbar.hidden = false;
    this.body.appendChild(topbar);
    const balance = Object.assign(new FakeElement('output'), { id: 'hud-balance' });
    const wallet = Object.assign(new FakeElement('span'), { id: 'wallet-balance', textContent: '0' });
    balance.appendChild(wallet);
    this.body.appendChild(balance);
    this.body.appendChild(Object.assign(new FakeElement('div'), { id: 'phone-work-entry' }));
    this.body.appendChild(Object.assign(new FakeElement('div'), { id: 'phone-place-entry' }));
  }
  createElement(tag) {
    return new FakeElement(tag);
  }
  walk() {
    const out = [];
    const visit = node => {
      for (const child of node.children) {
        out.push(child);
        visit(child);
      }
    };
    visit(this.body);
    return out;
  }
  getElementById(id) {
    return this.walk().find(el => el.id === id) ?? null;
  }
  querySelector(selector) {
    return this.body.querySelector(selector);
  }
  querySelectorAll(selector) {
    return this.body.querySelectorAll(selector);
  }
}

function fixture(options = {}) {
  const {
    viewport = { width: 1440, height: 900, coarsePointer: false },
    nowStart = 1000,
    ...rest
  } = options;
  const snapshot = Object.prototype.hasOwnProperty.call(options, "snapshot")
    ? options.snapshot
    : { offers: [OFFER], places: [SHOP] };
  const doc = new FakeDocument();
  doc.body.appendChild(Object.assign(doc.createElement('button'), { id: 'phone-toggle' }));
  const clock = { t: nowStart };
  const opened = [];
  let snap = snapshot;
  let reads = 0;
  const hud = createStreetDiscoveryHud({
    doc,
    getStreetSnapshot: () => { reads += 1; return typeof snap === 'function' ? snap() : snap; },
    openStreetDetail: (kind, id) => { opened.push([kind, id]); },
    getViewport: () => viewport,
    now: () => clock.t,
    ...rest,
  });
  return {
    doc,
    hud,
    clock,
    opened,
    get reads() { return reads; },
    setSnapshot(next) { snap = next; },
    bar: () => doc.getElementById('street-discovery-bar'),
    items: () => doc.getElementById('street-discovery-bar')?.querySelectorAll('.street-discovery-item') ?? [],
    closeBtn: () => doc.getElementById('street-discovery-bar')?.querySelector('[data-street-discovery-close]') ?? null,
    detail: () => doc.getElementById('street-discovery-detail'),
    step(ms, ctx = {}) { clock.t += ms; return hud.update({ x: 0, z: 0 }, { movable: true, ...ctx }); },
    cleanup() { hud.dispose(); if (getLocale() !== DEFAULT_LOCALE) setLocale(DEFAULT_LOCALE); },
  };
}

test('无数据不占位：无单无店、空快照或非法快照不创建信息条 DOM，零余额不拦截展示', t => {
  for (const empty of [null, undefined, {}, { offers: [], places: [] }, { offers: 'bad', places: null }]) {
    const f = fixture({ snapshot: empty });
    t.after(() => f.cleanup());
    assert.equal(f.step(0, { showBar: true }), null);
    assert.equal(f.bar(), null, '空数据不得挂载信息条 DOM');
    assert.equal(f.hud.getState().visible, false);
  }

  const f = fixture({ snapshot: { offers: [], places: [], balance: 0 } });
  t.after(() => f.cleanup());
  assert.equal(f.step(0, { showBar: true }), null);
  assert.equal(f.bar(), null);

  // 零余额玩家照样看到跑腿报酬与真实商品价格
  f.setSnapshot({ offers: [OFFER], places: [SHOP], balance: 0 });
  const model = f.step(600, { showBar: true });
  assert.ok(model);
  assert.equal(f.hud.getState().visible, true);
  assert.match(f.bar().text, /顺路跑腿 · 巷口跑腿 · 直线 86 米 · 报酬 4.75 币/);
  assert.match(f.bar().text, /街角豆浆店 · 热豆浆 3 币/);
  assert.equal(f.doc.getElementById('phone-work-entry') !== null, true);
  assert.equal(f.doc.getElementById('phone-place-entry') !== null, true);
});

test('远单保留真实直线距离与未取状态，缺直距不宣称距离，过滤预付/非步行/过期单', t => {
  const f = fixture({ snapshot: { offers: [FAR_OFFER], places: [] } });
  t.after(() => f.cleanup());
  f.step(0, { showBar: true });
  assert.match(f.bar().text, /顺路跑腿 · 远郊配送站 · 直线 1.3 公里 · 报酬 9.5 币/);

  f.setSnapshot({ offers: [{ ...OFFER, id: 'o2', name: '近处顺路单', distanceM: 850, ready: false }], places: [] });
  f.step(500, { showBar: true });
  assert.match(f.bar().text, /直线 850 米 · 报酬 4.75 币/);
  assert.doesNotMatch(f.bar().text, /附近|可接|秒/);

  // 缺直距时不显示距离标签
  f.setSnapshot({ offers: [{ ...OFFER, id: 'o3', distanceM: null }], places: [] });
  f.step(500, { showBar: true });
  assert.equal(f.items()[0].textContent, '顺路跑腿 · 巷口跑腿 · 报酬 4.75 币');
  assert.doesNotMatch(f.bar().text, /直线/);

  // WP-D 规则：非步行、需预付、已过期、无效报酬不占位
  for (const bad of [
    { ...OFFER, walkable: false }, { ...OFFER, requiresPayment: true }, { ...OFFER, upfrontYuan: 2 },
    { ...OFFER, expired: true }, { ...OFFER, rewardYuan: NaN }, { ...OFFER, rewardYuan: -1 },
  ]) {
    f.setSnapshot({ offers: [bad], places: [] });
    f.step(500, { showBar: true });
    assert.equal(f.hud.getState().visible, false, `无效单不得展示: ${JSON.stringify(bad)}`);
  }
});

test('无价只显示店名、不猜价，零价是真实价格，文本经 textContent 转义无 XSS', t => {
  for (const priceYuan of [undefined, null, NaN, -5, Infinity, '3']) {
    const f = fixture({ snapshot: { offers: [], places: [{ ...SHOP, priceYuan }] } });
    t.after(() => f.cleanup());
    f.step(0, { showBar: true });
    assert.equal(f.items()[0].textContent, '街角豆浆店');
    assert.doesNotMatch(f.bar().text, /undefined|NaN|null|币/);
  }

  const zero = fixture({ snapshot: { offers: [], places: [{ ...SHOP, item: '白粥', priceYuan: 0 }] } });
  t.after(() => zero.cleanup());
  zero.step(0, { showBar: true });
  assert.equal(zero.items()[0].textContent, '街角豆浆店 · 白粥 0 币');

  const xss = fixture({ snapshot: { offers: [{ ...OFFER, name: '<img src=x onerror=alert(1)>' }], places: [] } });
  t.after(() => xss.cleanup());
  xss.step(0, { showBar: true });
  assert.equal(xss.bar().querySelectorAll('img').length, 0);
  assert.ok(xss.bar().text.includes('<img src=x onerror=alert(1)>'));
});

test('余额复用收起的汇率说明，中英文与无障碍控件同步切换，无键盘占用', t => {
  const f = fixture();
  t.after(() => f.cleanup());
  const balance = f.doc.getElementById('hud-balance');
  const initialRate = Object.assign(f.doc.createElement('span'), { id: 'hud-currency-rate', hidden: true });
  balance.setAttribute('aria-describedby', initialRate.id);
  balance.appendChild(initialRate);
  const sentinel = f.doc.activeElement;
  f.step(0, { showBar: true });
  const rate = f.doc.getElementById(balance.getAttribute('aria-describedby'));
  assert.equal(rate, initialRate);
  assert.equal(rate.parentElement, balance);
  assert.equal(rate.hidden, true);
  assert.equal(rate.textContent, '1 长沙币 = 1 元人民币');

  assert.equal(f.doc.activeElement, sentinel, '呈现不得抢焦点');
  for (const el of f.doc.walk()) assert.equal(el.focusCalls, 0, '不得主动 focus 任何元素');

  const close = f.closeBtn();
  assert.equal(close.tagName, 'BUTTON');
  assert.equal(close.type, 'button');
  assert.equal(close.getAttribute('aria-label'), '关闭街区信息');
  assert.equal(close.getAttribute('title'), null);
  assert.equal(f.closeBtn().closest('aside').getAttribute('aria-label'), '附近街区信息');
  assert.doesNotMatch(f.bar().text, /\[E\]|倒计时|剩余\s*\d+\s*秒/);
  assert.equal(f.bar().querySelectorAll('kbd').length, 0, '不得占用或提示 E 键');
  for (const node of [f.bar(), ...f.items(), close]) {
    assert.equal(node.getAttribute('title'), null, '完整信息不得依赖 title');
  }
  // 只绑定 click，不注册键盘事件
  assert.deepEqual([...f.bar().listeners.keys()], ['click']);

  setLocale('en');
  f.hud.resetLocale();
  f.step(500, { showBar: true });
  assert.equal(getLocale(), 'en');
  assert.match(f.bar().text, /Errand · 巷口跑腿 · 86 m straight · Reward 4.75 coins/);
  assert.match(f.bar().text, /街角豆浆店 · 热豆浆 3 coins/);
  assert.equal(f.doc.getElementById('hud-currency-rate').textContent, '1 Changsha Coin = 1 CNY');
  assert.equal(f.closeBtn().getAttribute('aria-label'), 'Dismiss street info');

  setLocale('zh');
  f.step(500, { showBar: true });
  assert.match(f.bar().text, /顺路跑腿 · 巷口跑腿 · 直线 86 米 · 报酬 4.75 币/);
});

test('关闭后本次不再出现，关闭键不触发 openStreetDetail，dispose 清理挂载节点', t => {
  const f = fixture();
  t.after(() => f.cleanup());
  f.step(0, { showBar: true });
  assert.equal(f.bar().hidden, false);
  f.closeBtn().click();
  assert.equal(f.hud.getState().dismissed, true);
  assert.equal(f.bar().hidden, true);
  assert.deepEqual(f.opened, [], '关闭不得打开详情页');

  f.setSnapshot({ offers: [{ ...OFFER, id: 'new-offer', name: '新出现的单' }], places: [SHOP] });
  for (let i = 0; i < 10; i++) f.step(600, { showBar: true });
  assert.equal(f.hud.getState().visible, false, '关闭后本次会话不得再次出现');
  assert.equal(f.hud.getState().dismissed, true);

  f.hud.dispose();
  assert.equal(f.bar(), null, 'dispose 应移除动态挂载的信息条');
  assert.equal(f.doc.getElementById('hud-currency-rate'), null);
  f.cleanup(); // idempotent
});

test('180 秒生命周期：锚定首次可移动时刻，超时仅撤信息条且不产生弹窗/奖励/禁用手机入口', t => {
  const f = fixture({ nowStart: 0 });
  t.after(() => f.cleanup());
  // 首次可移动前停留再久也不计时、不占位
  for (let tms = 0; tms <= 60000; tms += 5000) {
    f.clock.t = tms;
    f.hud.update({ x: 0, z: 0, canMove: false }, { movable: false });
  }
  assert.equal(f.hud.getState().firstMovableAt, null);
  assert.equal(f.bar(), null);
  assert.equal(f.reads, 0, '未可移动时不拉取街区快照');

  f.clock.t = 60000;
  f.hud.update({ x: 0, z: 0 }, { movable: true, showBar: true });
  assert.equal(f.hud.getState().firstMovableAt, 60000);
  assert.equal(f.bar().hidden, false);

  f.clock.t = 60000 + STREET_DISCOVERY_TTL_MS - 1;
  f.hud.update({ x: 0, z: 0 }, { movable: true, showBar: true });
  assert.equal(f.hud.getState().visible, true, '179.999 秒仍在 180 秒窗口内');
  assert.equal(f.hud.getState().expired, false);

  f.clock.t = 60000 + STREET_DISCOVERY_TTL_MS;
  f.hud.update({ x: 0, z: 0 }, { movable: true, showBar: true });
  assert.equal(f.hud.getState().expired, true, '满 180 秒准时过期');
  assert.equal(f.bar().hidden, true, '超时仅撤下信息条');
  assert.deepEqual(f.opened, []);
  assert.notEqual(f.doc.getElementById('phone-work-entry'), null);
  assert.notEqual(f.doc.getElementById('phone-place-entry'), null);
  // 1:1 汇率说明仍在余额旁，便于超时后仍能复述金额含义
  assert.equal(f.doc.getElementById('hud-currency-rate')?.textContent, '1 长沙币 = 1 元人民币');
  // 超时后即使点击残留或后续帧也不再弹出、不触发详情
  f.closeBtn()?.click?.();
  for (let i = 0; i < 20; i++) f.step(1000, { showBar: true });
  assert.equal(f.hud.getState().visible, false);
  assert.deepEqual(f.opened, []);
});

test('活动单、交互提示、导航、室内、地下、拍照、面板与输入焦点绝对优先避让，解除后自动恢复', t => {
  const cases = [
    ['活动配送单', f => { f.context = { delivery: { run: { status: 'active' } } }; }],
    ['街头进行中订单', f => { f.context = { stateOverride: { order: { phase: 'fishing' } } }; }],
    ['NPC/互动提示可见', f => { const el = f.doc.createElement('div'); el.id = 'npc-hint'; f.doc.body.appendChild(el); }],
    ['街头互动条可见', f => { const el = f.doc.createElement('div'); el.id = 'street-life-bar'; f.doc.body.appendChild(el); }],
    ['导航带', f => { f.context = { navigationActive: true }; }],
    ['目标方向标签', f => { const el = f.doc.createElement('div'); el.id = 'target-bearing'; el.textContent = '东北 · 直距 120 米'; f.doc.body.appendChild(el); }],
    ['室内', f => { f.context = { inside: true }; }],
    ['地下', f => { f.context = { underground: true }; }],
    ['拍照模式', f => { f.doc.body.classList.add('photo-mode'); f.doc.body.dataset.playMode = 'photo'; }],
    ['面板打开(data-panel)', f => { f.doc.body.dataset.panel = 'map-panel'; }],
    ['手机页打开', f => { const shell = f.doc.createElement('dialog'); shell.id = 'smartphone-shell'; shell.open = true; f.doc.body.appendChild(shell); }],
    ['DOM 对话框打开', f => { const dlg = f.doc.createElement('section'); dlg.className = 'dialog'; dlg.setAttribute('role', 'dialog'); f.doc.body.appendChild(dlg); }],
    ['输入框聚焦', f => { const input = f.doc.createElement('input'); f.doc.body.appendChild(input); f.doc.activeElement = input; }],
  ];

  for (const [label, apply] of cases) {
    const f = fixture();
    t.after(() => f.cleanup());
    f.step(0, { showBar: true });
    assert.equal(f.bar().hidden, false, `${label} 前置条件应可见`);

    apply(f);
    const ctx = f.context ?? {};
    const state = { ...(ctx.stateOverride ?? {}), canMove: true };
    // 跨过节流间隔后触发完整检查
    f.clock.t += 600;
    const out = f.hud.update(state, { movable: true, ...ctx });
    assert.equal(out, null, `${label} 必须避让隐藏`);
    assert.equal(f.bar().hidden, true, `${label} bar.hidden`);
    assert.equal(f.hud.getState().visible, false, `${label} visible`);
    assert.equal(f.hud.getState().lastReason !== '', true, `${label} 记录避让原因`);

    // 清除冲突后恢复展示，不消耗关闭/过期状态
    f.doc.body.dataset.playMode = 'explore';
    f.doc.body.dataset.panel = '';
    f.doc.body.classList.remove('photo-mode');
    for (const el of [...f.doc.body.children]) {
      if (['npc-hint', 'street-life-bar', 'target-bearing', 'smartphone-shell'].includes(el.id)
        || el.tagName === 'SECTION' || el.tagName === 'DIALOG' || el.tagName === 'INPUT') el.remove();
    }
    if (f.doc.activeElement !== f.doc.body) f.doc.activeElement = f.doc.body;
    f.context = {};
    f.clock.t += 600;
    f.hud.update({ canMove: true }, { movable: true, showBar: true });
    assert.equal(f.bar().hidden, false, `${label} 解除后信息条应恢复`);
  }
});

test('避让期间不拉取全城快照（无扫描放大），且 180 秒时钟不因避让暂停', t => {
  const f = fixture({ nowStart: 0 });
  t.after(() => f.cleanup());
  f.hud.update({ canMove: true }, { movable: true, panelOpen: true });
  assert.equal(f.reads, 0, '面板打开期间直接跳过快照读取');
  f.step(500, { showBar: true });
  assert.equal(f.reads, 1);

  // 面板打开跨过 180 秒，关闭面板时已过期不弹出
  f.clock.t = STREET_DISCOVERY_TTL_MS + 1;
  f.hud.update({ canMove: true }, { movable: true, panelOpen: true });
  assert.equal(f.hud.getState().expired, true);
  f.clock.t += 500;
  f.hud.update({ canMove: true }, { movable: true, showBar: true });
  assert.equal(f.hud.getState().visible, false);
});

test('HUD 更新节流：高频调用不每帧扫描快照、不重复重建按钮，500ms 后按 HUD 节拍刷新', t => {
  const f = fixture({ nowStart: 0 });
  t.after(() => f.cleanup());
  f.step(0, { showBar: true });
  const firstButtons = f.items();
  for (let ms = 16; ms < 480; ms += 16) {
    f.clock.t = ms;
    f.hud.update({ canMove: true, x: ms }, { movable: true });
  }
  assert.equal(f.reads, 1, '480ms 内 30 次帧级 update 只读取一次快照');
  assert.equal(f.hud.getState().snapshotReads, 1);
  assert.deepEqual(f.items(), firstButtons, '签名未变时不替换按钮节点（避免焦点抖动）');

  f.clock.t = 501;
  f.hud.update({ canMove: true }, { movable: true, showBar: true });
  assert.equal(f.reads, 2, '到达 500ms HUD 节拍后才重新读取快照');
});

test('老档无新增弹出：isNewCharacter=false、预存进度存档、Journey 历史与快照标记均不弹', t => {
  // 1) 显式布尔与函数
  for (const flag of [false, () => false]) {
    const f = fixture({ isNewCharacter: flag });
    t.after(() => f.cleanup());
    f.step(0, { showBar: true });
    assert.equal(f.bar(), null, '老档不得创建信息条 DOM');
    assert.equal(f.doc.getElementById('hud-currency-rate'), null, '老档余额 DOM 保持原样');
  }

  // 2) 进入前 localStorage 已有生活进度存档
  const storedDoc = new FakeDocument();
  const storedStorage = { getItem: key => (key === PROGRESS_KEY ? JSON.stringify({ distanceWalked: 3200, savedAt: '2026-12-01T00:00:00Z' }) : null) };
  const storedHud = createStreetDiscoveryHud({
    doc: storedDoc,
    storage: storedStorage,
    getStreetSnapshot: () => ({ offers: [OFFER], places: [SHOP] }),
    now: () => 500,
  });
  t.after(() => storedHud.dispose());
  storedHud.update({ canMove: true }, { movable: true });
  assert.equal(storedHud.getState().eligible, false);
  assert.equal(storedDoc.getElementById('street-discovery-bar'), null);

  // 3) Journey 已有历史足迹（如继续旅程恢复）
  const j = fixture({ getJourney: () => ({ snapshot: () => ({ distance: 1500, visited: ['poi-1'] }) }) });
  t.after(() => j.cleanup());
  j.step(0, { showBar: true });
  assert.equal(j.hud.getState().eligible, false);
  assert.equal(j.bar(), null);

  // 4) 快照返回老档/回归标记（未显式配置布尔时）
  const s = fixture({ snapshot: { offers: [OFFER], places: [SHOP], isNewCharacter: false } });
  t.after(() => s.cleanup());
  s.step(0, { showBar: true });
  assert.equal(s.hud.getState().eligible, false);
  assert.equal(s.hud.getState().visible, false);

  // 新角色资格与进城展示分开验证，手机入口可独立承接未读提示。
  const fresh = fixture({ storage: { getItem: () => null }, getJourney: () => ({ snapshot: () => ({ distance: 0, photos: {}, discoveries: {} }) }) });
  t.after(() => fresh.cleanup());
  const phone = fresh.doc.getElementById('phone-toggle');
  const bar = Object.assign(fresh.doc.createElement('aside'), { id: 'street-discovery-bar', hidden: true });
  const items = fresh.doc.createElement('div');
  items.dataset.streetDiscoveryItems = '';
  bar.appendChild(items);
  fresh.doc.querySelector('.ride-hud').appendChild(bar);
  fresh.step(0);
  assert.equal(fresh.hud.getState().eligible, true);
  assert.equal(fresh.bar(), bar);
  assert.equal(bar.hidden, true);
  assert.equal(fresh.hud.getState().visible, false);
  assert.equal(phone.hidden, false);
  assert.equal(phone.classList.contains('has-unread'), true);
  assert.deepEqual(fresh.opened, []);
  fresh.step(500, { showBar: true });
  assert.equal(bar.hidden, false);
  assert.equal(phone.classList.contains('has-unread'), false);
  assert.equal(fresh.items().length, 2);
  assert.equal(bar.listeners.get('click')?.length, 1);
  fresh.items()[0].click();
  assert.deepEqual(fresh.opened, [['offer', OFFER.id]]);
});

test('窄屏 390×844 只留一行摘要和关闭键，主动展开后完整信息可读且不依赖 title，触控命中达标', t => {
  const f = fixture({ viewport: { width: 390, height: 844, coarsePointer: true } });
  t.after(() => f.cleanup());
  const model = f.step(0, { showBar: true });
  assert.equal(model.compact, true);
  const bar = f.bar();
  assert.equal(bar.dataset.layout, 'compact');
  assert.equal(bar.hidden, false);
  assert.equal(f.items().length, 1, '窄屏折叠态只能有一个摘要按钮');
  const summary = f.items()[0];
  assert.equal(summary.dataset.streetDiscoverySummary, 'true');
  assert.equal(summary.textContent.includes('\n'), false, '摘要必须单行');
  assert.match(summary.textContent, /顺路跑腿 · 巷口跑腿/);
  assert.equal(summary.getAttribute('aria-expanded'), 'false');
  assert.equal(summary.getAttribute('aria-controls'), 'street-discovery-detail');
  const detail = f.detail();
  assert.equal(detail.hidden, true);
  assert.equal(detail.children.length, 0, '折叠态详情区不占空间');
  assert.notEqual(f.closeBtn(), null);

  // 主动展开：完整跑腿（含直距与报酬）、完整店铺与 1:1 汇率全部可读，无需 title；首击只展开，不直接跳转详情
  summary.click();
  assert.equal(f.hud.getState().expanded, true);
  assert.equal(summary.getAttribute('aria-expanded'), 'true');
  assert.equal(detail.hidden, false);
  assert.match(detail.text, /顺路跑腿 · 巷口跑腿 · 直线 86 米 · 报酬 4.75 币/);
  assert.match(detail.text, /街角豆浆店 · 热豆浆 3 币/);
  assert.match(detail.text, /1 长沙币 = 1 元人民币/);
  assert.deepEqual(f.opened, [], '窄屏折叠态首击摘要只展开详情，不直接跳转');
  for (const node of [bar, summary, detail, ...detail.children]) {
    assert.equal(node.getAttribute('title'), null);
  }

  // 点击展开后的详情按钮才触发 openStreetDetail，且同步携带当前摘要项的 kind/id
  const openBtn = detail.querySelector('[data-street-discovery-open="true"]');
  assert.notEqual(openBtn, null, '展开态应渲染查看详情按钮');
  assert.equal(openBtn.dataset.streetDiscoveryKind, 'offer');
  assert.equal(openBtn.dataset.streetDiscoveryId, 'offer-near');
  openBtn.click();
  assert.deepEqual(f.opened, [['offer', 'offer-near']], '点击展开后的详情按钮才经 openStreetDetail 打开手机工作/详情页');

  // 再次点击摘要只收起，不重复打开详情
  summary.click();
  assert.equal(f.hud.getState().expanded, false);
  assert.equal(summary.getAttribute('aria-expanded'), 'false');
  assert.equal(detail.hidden, true);
  assert.deepEqual(f.opened, [['offer', 'offer-near']]);

  // 触控命中 CSS：44px 最小触控目标、单行不换行、隐藏时不拦截指针
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\[data-touch\] #street-discovery-bar \.street-discovery-item\s*\{\s*min-height:\s*44px/);
  assert.match(css, /\[data-touch\] #street-discovery-bar \.street-discovery-close\s*\{\s*min-width:\s*44px;\s*min-height:\s*44px/);
  assert.match(css, /#street-discovery-bar\[data-layout="compact"\] \.street-discovery-item\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /#street-discovery-bar\[data-layout="compact"\]\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(css, /#street-discovery-bar\[hidden\][^{]*\{[^}]*display:\s*none/);
});

test('点击重新查 ID：目标过期或资格失效时刷新信息条而不打开旧详情，有效时原样打开详情', t => {
  let current = { offers: [OFFER], places: [SHOP] };
  const f = fixture({ snapshot: () => current });
  t.after(() => f.cleanup());
  f.step(0, { showBar: true });

  // 点击时重新拉取最新快照：报酬更新后仍能按 ID 找到并打开
  current = { offers: [{ ...OFFER, rewardYuan: 6.25 }], places: [SHOP] };
  f.items()[0].click();
  assert.deepEqual(f.opened, [['offer', 'offer-near']]);
  assert.match(f.bar().text, /报酬 6.25 币/);

  // 目标已从快照消失（例如被接走或过期）：不打开旧 ID，刷新当前选择
  f.opened.length = 0;
  current = { offers: [], places: [SHOP] };
  const staleBtn = f.items()[0];
  staleBtn.click();
  assert.deepEqual(f.opened, [], '消失的 ID 不得传给 openStreetDetail');
  assert.equal(f.bar().text.includes('巷口跑腿'), false, '信息条应刷新掉已消失的旧单');
  assert.match(f.bar().text, /街角豆浆店/);

  // 店铺详情打开
  const placeBtn = f.items().find(b => b.dataset.streetDiscoveryKind === 'place');
  placeBtn.click();
  assert.deepEqual(f.opened, [['place', 'shop-milk']]);

  // 目标仍在列表但已变成预付/非步行（不再符合零本钱步行规则）也不打开
  current = { offers: [{ ...OFFER, id: 'offer-near', upfrontYuan: 3, walkable: true }], places: [] };
  f.hud.resetLocale();
  f.clock.t += 600;
  f.step(0, { showBar: true });
  f.opened.length = 0;
  current = { offers: [{ ...OFFER, upfrontYuan: 3 }], places: [] };
  f.items()[0]?.click?.();
  assert.deepEqual(f.opened, []);
});

test('shouldSuppressStreetDiscovery 与 formatStreetLifeModel 纯函数契约稳定', () => {
  assert.equal(shouldSuppressStreetDiscovery({}).suppressed, false);
  assert.equal(shouldSuppressStreetDiscovery({ delivery: { run: { status: 'completed' } } }).suppressed, false);
  assert.equal(shouldSuppressStreetDiscovery({ delivery: { run: { status: 'active' } } }).reason, 'active-order');
  assert.equal(shouldSuppressStreetDiscovery({ underground: true }).reason, 'underground');
  assert.equal(shouldSuppressStreetDiscovery({ inside: true }).reason, 'inside');
  assert.equal(formatStreetLifeModel({ offer: null, place: null }), null);
  assert.equal(STREET_DISCOVERY_TTL_MS, 180_000);
});

test('createGameHud 接线契约：可选 getStreetSnapshot/openStreetDetail 注入、HUD 更新挂载与 dispose 释放', () => {
  const src = readFileSync(new URL('../src/game-hud.mjs', import.meta.url), 'utf8');
  const start = src.indexOf('export function createGameHud(');
  const end = src.indexOf('export function completionReceiptText(');
  const body = src.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(body, /getStreetSnapshot=null,openStreetDetail=null/);
  assert.match(body, /createStreetDiscoveryHud\(\{/);
  assert.match(body, /streetDiscovery\.update\(state,/);
  assert.match(body, /streetDiscovery\.resetLocale\(\)/);
  assert.match(body, /streetDiscovery\.dispose\(\)/);
  assert.doesNotMatch(body, /PointLight|requestAnimationFrame|setInterval|keydown/);
});

test('WP-V071-HUD 性能与防 Reflow 回归：travel-stamps 单次批写、frameKey 零 JSON 且保留 keysSig、syncFishingHud 读先于写', () => {
  const src = readFileSync(new URL('../src/game-hud.mjs', import.meta.url), 'utf8');

  // 1) travel-stamps 不再出现 innerHTML += 重复序列化
  assert.doesNotMatch(src, /travel-stamps['"`]\)\s*\.innerHTML\s*\+=/);
  assert.doesNotMatch(src, /travelStampsEl\.innerHTML\s*\+=/);

  // 2) drawMinimap frameKey 去 JSON.stringify，且保留 keysSig(data.discoveries) 键名签名
  const drawStart = src.indexOf('function drawMinimap(');
  const drawEnd = src.indexOf('miniFrameKey=frameKey;', drawStart);
  assert.ok(drawStart > 0 && drawEnd > drawStart);
  const drawSlice = src.slice(drawStart, drawEnd);
  assert.doesNotMatch(drawSlice, /const\s+frameKey\s*=\s*JSON\.stringify\(/);
  assert.match(drawSlice, /const\s+frameKey\s*=/);
  assert.match(drawSlice, /keysSig\(data\.discoveries\)/);

  // 3) syncFishingHud 在 replaceChildren 之前读取 getBoundingClientRect，避免写后读强制同步 Reflow
  const syncStart = src.indexOf('export function syncFishingHud(');
  const syncEnd = src.indexOf('export function taxiRideControls(');
  const syncBody = src.slice(syncStart, syncEnd);
  assert.ok(syncStart > 0 && syncEnd > syncStart);
  const readIdx = syncBody.indexOf('getBoundingClientRect');
  const writeIdx = syncBody.indexOf('actionsEl.replaceChildren');
  assert.ok(readIdx > 0 && writeIdx > readIdx, 'bar.getBoundingClientRect 必须在 actionsEl.replaceChildren 之前调用');
  assert.doesNotMatch(syncBody, /PointLight|requestAnimationFrame|setInterval|keydown/);

  // 4) 运行时验证 syncFishingHud 读写顺序与 --hud-action-clearance 同步写入
  const events = [];
  const styleProps = new Map();
  const makeNode = (tag, extra = {}) => {
    const el = new FakeElement(tag);
    Object.assign(el, extra);
    return el;
  };
  const bar = makeNode('div', {
    getBoundingClientRect() {
      events.push('read-rect');
      return { height: 64 };
    },
  });
  const line = makeNode('div');
  const actions = makeNode('div');
  const origReplace = actions.replaceChildren.bind(actions);
  actions.replaceChildren = (...nodes) => {
    events.push('write-actions');
    return origReplace(...nodes);
  };
  const root = {
    style: {
      setProperty(k, v) { styleProps.set(k, v); },
      getPropertyValue(k) { return styleProps.get(k) ?? ''; },
    },
  };
  const byId = new Map([['street-life-bar', bar], ['street-life-line', line], ['street-life-actions', actions]]);
  const mockDoc = {
    documentElement: root,
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new FakeElement(tag),
  };

  syncFishingHud(mockDoc, {
    venue: { venue: { name: '茶颜悦色', portalId: 'p1' }, inside: true, station: { id: 'pickup' }, atExit: true },
  });
  assert.deepEqual(events, ['read-rect', 'write-actions']);
  assert.equal(root.style.getPropertyValue('--hud-action-clearance'), '172px');

  syncFishingHud(mockDoc, {});
  assert.equal(root.style.getPropertyValue('--hud-action-clearance'), '168px');
});
