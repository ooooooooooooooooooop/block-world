import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_KEYS, bindGameInput } from '../src/game-input.mjs';

function createEmitter() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, event) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    },
  };
}

function createElement(tagName, props = {}) {
  const attrs = new Map(Object.entries(props.attributes ?? {}));
  return Object.assign(createEmitter(), {
    tagName: tagName.toUpperCase(),
    id: props.id ?? '',
    type: props.type ?? '',
    hidden: props.hidden ?? false,
    disabled: props.disabled ?? false,
    readOnly: props.readOnly ?? false,
    isConnected: props.isConnected ?? true,
    style: {},
    clientHeight: 720,
    contains(node) {
      return node === this;
    },
    closest() {
      return null;
    },
    matches() {
      return false;
    },
    focus() {},
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    ...props,
  });
}

function createHarness(initial = {}) {
  const win = createEmitter();
  win.performance = { now: () => 100 };

  const loadingEl = createElement('div', { id: 'loading', hidden: true });
  const canvas = createElement('canvas', { id: 'world' });
  const body = createElement('body');

  const doc = Object.assign(createEmitter(), {
    defaultView: win,
    hidden: false,
    body,
    documentElement: createElement('html'),
    activeElement: canvas,
    pointerLockElement: null,
    getElementById(id) {
      if (id === 'loading') return loadingEl;
      return null;
    },
  });
  canvas.ownerDocument = doc;

  const state = {
    started: true,
    mode: 'explore',
    panel: null,
    movement: true,
    look: true,
    mobility: { mode: 'walk', vehicleKind: null },
    modal: null,
    ...initial,
  };

  const actions = [];
  const binding = bindGameInput({
    canvas,
    getContext: () => ({
      started: state.started,
      mode: state.mode,
      panel: state.panel,
      movement: state.movement,
      look: state.look,
      mobility: state.mobility,
    }),
    getModal: () => state.modal,
    onAction(action) {
      actions.push(action);
      if (action === 'help') {
        if (state.panel === 'help-panel') {
          state.panel = null;
          state.modal = null;
          state.movement = true;
          state.look = true;
        } else {
          state.panel = 'help-panel';
          state.modal = createElement('section', { id: 'help-panel' });
          state.movement = false;
          state.look = false;
        }
      } else if (action === 'back') {
        if (state.panel === 'help-panel') {
          state.panel = null;
          state.modal = null;
          state.movement = true;
          state.look = true;
        }
      }
    },
  });

  function dispatchKey({
    code = 'KeyH',
    key = 'h',
    repeat = false,
    ctrlKey = false,
    metaKey = false,
    altKey = false,
    isComposing = false,
    keyCode = 0,
    target = doc.activeElement,
    defaultPrevented = false,
  } = {}) {
    let prevented = defaultPrevented;
    const event = {
      type: 'keydown',
      code,
      key,
      repeat,
      ctrlKey,
      metaKey,
      altKey,
      isComposing,
      keyCode,
      target,
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        prevented = true;
      },
    };
    win.emit('keydown', event);
    return { prevented };
  }

  return { win, doc, canvas, state, actions, binding, dispatchKey };
}

test('KeyH 映射为 help，首次按 H 打开帮助面板，长按 repeat=true 不反复切换，再次按 H 关闭', () => {
  assert.equal(ACTION_KEYS.KeyH, 'help');
  const h = createHarness();
  try {
    const openEv = h.dispatchKey({ code: 'KeyH', key: 'h', repeat: false });
    assert.equal(openEv.prevented, true);
    assert.equal(h.state.panel, 'help-panel');
    assert.equal(h.state.modal?.id, 'help-panel');
    assert.deepEqual(h.actions, ['help']);

    // 长按 H（repeat=true）不得反复切换
    h.dispatchKey({ code: 'KeyH', key: 'h', repeat: true });
    h.dispatchKey({ code: 'KeyH', key: 'h', repeat: true });
    assert.equal(h.state.panel, 'help-panel');
    assert.deepEqual(h.actions, ['help']);

    // 帮助面板打开后再次按 H 关闭
    const closeEv = h.dispatchKey({ code: 'KeyH', key: 'h', repeat: false });
    assert.equal(closeEv.prevented, true);
    assert.equal(h.state.panel, null);
    assert.equal(h.state.modal, null);
    assert.deepEqual(h.actions, ['help', 'help']);
  } finally {
    h.binding.dispose();
  }
});

test('帮助面板打开后按 Esc 关闭，且长按 Esc 不重复触发', () => {
  const h = createHarness();
  try {
    h.dispatchKey({ code: 'KeyH', key: 'h' });
    assert.equal(h.state.panel, 'help-panel');

    const escEv = h.dispatchKey({ code: 'Escape', key: 'Escape', repeat: false });
    assert.equal(escEv.prevented, true);
    assert.equal(h.state.panel, null);
    assert.deepEqual(h.actions, ['help', 'back']);

    h.dispatchKey({ code: 'Escape', key: 'Escape', repeat: true });
    assert.deepEqual(h.actions, ['help', 'back']);
  } finally {
    h.binding.dispose();
  }
});

test('支持无 code 或 Unidentified 时按 e.key 大小写识别 H，IME 组字态不误触发', () => {
  const h = createHarness();
  try {
    h.dispatchKey({ code: '', key: 'H' });
    assert.equal(h.state.panel, 'help-panel');

    h.dispatchKey({ code: 'Unidentified', key: 'h' });
    assert.equal(h.state.panel, null);

    // IME 组字态不触发
    h.dispatchKey({ code: 'KeyH', key: 'h', isComposing: true });
    h.dispatchKey({ code: 'KeyH', key: 'Process', keyCode: 229 });
    assert.equal(h.state.panel, null);
    assert.deepEqual(h.actions, ['help', 'help']);
  } finally {
    h.binding.dispose();
  }
});

test('按钮、canvas 与非文本控件聚焦时按 H 正常触发，不阻断漫游期首次打开', () => {
  const h = createHarness();
  try {
    const hudButton = createElement('button', { id: 'toolbar-map-button' });
    h.doc.activeElement = hudButton;
    h.dispatchKey({ code: 'KeyH', key: 'h', target: hudButton });
    assert.equal(h.state.panel, 'help-panel');

    // 帮助面板内按钮聚焦时再按 H 也能正常关闭
    const closeBtn = createElement('button', { id: 'help-recover-button' });
    h.doc.activeElement = closeBtn;
    h.dispatchKey({ code: 'KeyH', key: 'h', target: closeBtn });
    assert.equal(h.state.panel, null);

    // 非文本 input（如 checkbox）聚焦时不阻断 H
    const checkbox = createElement('input', { type: 'checkbox' });
    h.doc.activeElement = checkbox;
    h.dispatchKey({ code: 'KeyH', key: 'h', target: checkbox });
    assert.equal(h.state.panel, 'help-panel');
    assert.deepEqual(h.actions, ['help', 'help', 'help']);
  } finally {
    h.binding.dispose();
  }
});

test('聊天输入、文本输入框、textarea 与 contenteditable 聚焦时按 H 严格不穿透', () => {
  const h = createHarness();
  try {
    const chatInput = createElement('input', { id: 'chat-input', type: 'text' });
    const searchInput = createElement('input', { id: 'search-input', type: 'search' });
    const textarea = createElement('textarea', { id: 'note-editor' });
    const editableDiv = createElement('div', { id: 'rich-editor', isContentEditable: true });
    const attrEditableDiv = createElement('div', {
      id: 'attr-editor',
      attributes: { contenteditable: 'true' },
    });

    for (const el of [chatInput, searchInput, textarea, editableDiv, attrEditableDiv]) {
      h.doc.activeElement = el;
      const ev = h.dispatchKey({ code: 'KeyH', key: 'h', target: el });
      assert.equal(ev.prevented, false, `expected ${el.id} not to trigger help`);
      assert.equal(h.state.panel, null);
    }
    assert.deepEqual(h.actions, []);
  } finally {
    h.binding.dispose();
  }
});

test('手机、确认框、照片弹层及其他面板打开时按 H 严格不穿透', () => {
  const h = createHarness();
  try {
    // 1. 手机打开
    h.state.modal = createElement('dialog', { id: 'smartphone-shell' });
    h.dispatchKey({ code: 'KeyH', key: 'h' });
    assert.deepEqual(h.actions, []);

    // 2. 确认框单独打开
    h.state.modal = createElement('section', { id: 'confirm-dialog' });
    h.dispatchKey({ code: 'KeyH', key: 'h' });
    assert.deepEqual(h.actions, []);

    // 3. 确认框叠加在帮助面板上方时也不得穿透
    h.state.panel = 'help-panel';
    h.state.modal = createElement('section', { id: 'confirm-dialog' });
    h.dispatchKey({ code: 'KeyH', key: 'h' });
    assert.deepEqual(h.actions, []);

    // 4. 照片弹层打开
    h.state.panel = null;
    h.state.modal = createElement('div', { id: 'postcard-lightbox' });
    h.dispatchKey({ code: 'KeyH', key: 'h' });
    assert.deepEqual(h.actions, []);

    // 5. 其他面板（如 map-panel）打开
    h.state.panel = 'map-panel';
    h.state.modal = createElement('section', { id: 'map-panel' });
    h.dispatchKey({ code: 'KeyH', key: 'h' });
    assert.deepEqual(h.actions, []);
  } finally {
    h.binding.dispose();
  }
});
