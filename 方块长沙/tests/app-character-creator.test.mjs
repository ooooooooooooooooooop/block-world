
import assert from 'node:assert/strict';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {bindCharacterCreator, readPlayerAppearance} from '../src/app-character-creator.mjs';
import {DEFAULT_PLAYER_APPEARANCE, encodePlayerAppearance} from '../src/player-appearance.mjs';
import {setLocale} from '../src/i18n.mjs';

export function fixture({failPreview = false, isNewSave = true, initial = DEFAULT_PLAYER_APPEARANCE} = {}) {
  const nodes = new Map(), calls = [], documentEvents = new Map();
  let focus, confirmed = initial, observerCallback;
  const document = {
    get activeElement() { return focus; },
    getElementById(id) { return nodes.get(id) ?? makeElement('div', id); },
    createElement: makeElement,
    addEventListener: (type, fn) => documentEvents.set(type, fn),
  };
  function makeElement(tag, id) {
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(), hidden: false, inert: false, value: '',
      children: [], attrs: new Map(), events: new Map(), style: {setProperty() {}},
      classList: {
        contains: name => classes.has(name), remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle: name => classes.has(name) ? (classes.delete(name), false) : (classes.add(name), true),
      },
      append(...children) {
        for (const child of children) {
          const old = child.parentElement;
          if (old) old.children.splice(old.children.indexOf(child), 1);
          child.parentElement = this;
          this.children.push(child);
        }
      },
      setAttribute(key, value) { this.attrs.set(key, value); },
      addEventListener(type, fn) { this.events.set(type, fn); },
      focus() { focus = this; },
      scrollIntoView() {},
      getContext() { return null; },
      setPointerCapture() {}, hasPointerCapture() { return false; },
      getBoundingClientRect() { return {left: 0, top: 0, width: 160, height: 160}; },
      set id(value) { nodes.set(value, this); this.nodeId = value; },
      get id() { return this.nodeId; },
    };
    if (id) node.id = id;
    return node;
  }
  document.getElementById('character-editor').hidden = true;
  const controller = bindCharacterCreator({
    document, isNewSave: () => isNewSave, getAppearance: () => confirmed,
    onConfirm(value, options) { confirmed = value; calls.push(['confirm', options]); },
    previewFactory: ({appearance, ...settings}) => {
      calls.push(['open', encodePlayerAppearance(appearance), settings.view, settings.angle, settings.action]);
      if (failPreview) throw Error('WebGL unavailable');
      return {
        setAppearance: value => calls.push(['appearance', value]),
        updateDecal: bytes => calls.push(['decal', bytes?.slice()]),
        setView: value => calls.push(['view', value]), setAngle: value => calls.push(['angle', value]),
        setAction: value => calls.push(['action', value]),
        resize: () => calls.push('resize'), dispose: () => calls.push('dispose'),
      };
    },
    observeSize: callback => {
      observerCallback = callback;
      return {observe: () => calls.push('observe'), disconnect: () => calls.push('disconnect')};
    },
  });
  return {$: document.getElementById, controller, calls, documentEvents, resize: () => observerCallback(),
    get confirmed() { return confirmed; }, get focus() { return focus; }};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  test('creation opens a full 32° draft, translates in place and discards edits on Escape', t => {
    t.after(() => setLocale());
    const {$, controller, calls, documentEvents, resize} = fixture();
    controller.open({enter: true});
    assert.deepEqual(calls[0], ['open', 'p1-0000000', 'full', 32, 'idle']);
    assert.equal($('world').inert, true);
    assert.equal($('welcome-actions').hidden, true);
    $('character-tab-hair').onclick();
    $('character-hairStyle-5').onclick();
    resize();
    setLocale('en');
    controller.locale();
    assert.equal($('character-hairStyle-5').children.at(-1).textContent, 'Ear-length bob');
    assert.equal($('character-hairStyle-5').attrs.get('aria-pressed'), 'true');
    documentEvents.get('keydown')({
      key: 'Escape', stopPropagation() { calls.push('stopped'); }, preventDefault() { calls.push('prevented'); },
    });
    assert.deepEqual(calls.slice(-5), ['resize', 'stopped', 'prevented', 'disconnect', 'dispose']);
    assert.equal($('world').inert, false);
    assert.equal($('welcome-actions').hidden, false);
    controller.open({enter: true});
    assert.equal($('character-hairStyle-0').attrs.get('aria-pressed'), 'true');
    assert.equal($('character-tab-body').attrs.get('aria-selected'), 'true');
  });

  test('WebGL fallback allows both steps and rapid confirmation commits only once', () => {
    const ui = fixture({failPreview: true}), {$, calls} = ui;
    ui.controller.open({enter: true});
    assert.equal($('character-canvas').hidden, true);
    assert.equal($('character-preview-status').hidden, false);
    $('character-hairStyle-1').onclick();
    const submit = () => $('character-resident').onsubmit({preventDefault() {}});
    submit();
    assert.equal(calls.length, 1);
    $('character-next').onclick();
    $('character-name-random').onclick();
    submit();
    submit();
    ui.controller.open({enter: true});
    assert.equal($('character-editor').hidden, true);
    assert.equal(ui.confirmed.hairStyle, 1);
    assert.equal(ui.focus, $('start-button'));
    assert.deepEqual(calls, [['open', 'p1-0000000', 'full', 32, 'idle'], ['confirm', {enter: true}]]);
  });

  test('v1 appearance keeps the encoded form and prefers an explicit eye shape to its alias', () => {
    const appearance = {...DEFAULT_PLAYER_APPEARANCE, hairStyle: 4, shirtColor: 5};
    assert.deepEqual(readPlayerAppearance(encodePlayerAppearance(appearance)), appearance);
    assert.deepEqual(readPlayerAppearance({...appearance, eyeStyle: 2, unrecognized: 42}), appearance);
    assert.equal(readPlayerAppearance({version: 1, eyeStyle: 2}).eyeShape, 2);
    assert.equal(readPlayerAppearance({eyeStyle: '2'}).eyeShape, 0);
    assert.equal(readPlayerAppearance(Object.create({eyeStyle: 2})).eyeShape, 0);
    for (const bad of [undefined, null, 42, 'p1-0000990', 'p2-0000405', {...appearance, version: 2}]) {
      assert.deepEqual(readPlayerAppearance(bad), DEFAULT_PLAYER_APPEARANCE);
    }
  });

  test('saved characters cannot open creation from single-player or online entry', () => {
    const ui = fixture({isNewSave: false});
    ui.controller.open({enter: true});
    ui.controller.open({onCreated: () => assert.fail('unexpected creation')});
    assert.equal(ui.$('character-editor').hidden, true);
    assert.equal(ui.$('world').inert, false);
    assert.deepEqual(ui.calls, []);
  });

  test('默认直接进城仅在 newSave 且 enterOnConfirm 时显示，点击走完 commitAndClose 清理链且仅提交一次', () => {
    const nodes = new Map(), calls = [];
    let focus, confirmed = DEFAULT_PLAYER_APPEARANCE;
    function makeNode(tag, id) {
      const classes = new Set();
      const node = {
        tagName: tag.toUpperCase(), hidden: false, inert: false, value: '',
        children: [], attrs: new Map(), events: new Map(), style: {setProperty() {}},
        classList: {
          contains: name => classes.has(name), remove: (...names) => names.forEach(n => classes.delete(n)),
          toggle: name => classes.has(name) ? (classes.delete(name), false) : (classes.add(name), true),
        },
        append(...children) {
          for (const child of children) {
            const old = child.parentElement;
            if (old) old.children.splice(old.children.indexOf(child), 1);
            child.parentElement = this;
            this.children.push(child);
          }
        },
        insertBefore(node, ref) {
          const old = node.parentElement;
          if (old) old.children.splice(old.children.indexOf(node), 1);
          node.parentElement = this;
          const idx = this.children.indexOf(ref);
          if (idx === -1) this.children.push(node);
          else this.children.splice(idx, 0, node);
        },
        setAttribute(key, value) { this.attrs.set(key, value); },
        addEventListener(type, fn) { this.events.set(type, fn); },
        focus() { focus = this; },
        scrollIntoView() {},
        getContext() { return null; },
        setPointerCapture() {}, hasPointerCapture() { return false; },
        getBoundingClientRect() { return {left: 0, top: 0, width: 160, height: 160}; },
        set id(value) { nodes.set(value, this); this.nodeId = value; },
        get id() { return this.nodeId; },
      };
      if (id) node.id = id;
      return node;
    }
    const document = {
      get activeElement() { return focus; },
      getElementById(id) { return nodes.get(id) ?? makeNode('div', id); },
      createElement: makeNode,
      addEventListener() {},
    };
    document.getElementById('character-editor').hidden = true;
    const actionsRow = makeNode('div');
    actionsRow.className = 'character-actions';
    actionsRow.append(document.getElementById('character-next'));

    const controller = bindCharacterCreator({
      document,
      isNewSave: () => true,
      getAppearance: () => confirmed,
      spawnPresets: [
        {id: 'wuyi', name: {zh: '五一广场', en: 'Wuyi Square'}, vibe: {zh: '', en: ''}, target: {kind: 'poi'}},
      ],
      initialSpawnId: 'wuyi',
      onConfirm(value, options) { confirmed = value; calls.push(['confirm', options]); },
      previewFactory: () => ({
        setAppearance() {}, setView() {}, setAngle() {}, setAction() {},
        resize() {}, stop() { calls.push('stop'); }, dispose(opts) { calls.push(['dispose', opts]); },
      }),
      observeSize: () => ({observe() {}, disconnect() { calls.push('disconnect'); }}),
    });

    const quickEnter = document.getElementById('character-quick-enter');
    assert.equal(quickEnter.parentElement, actionsRow);
    assert.equal(actionsRow.children[0], quickEnter);

    // enter: false -> hidden
    controller.open({enter: false});
    assert.equal(quickEnter.hidden, true);
    controller.close();
    calls.length = 0;

    // enter: true -> visible, clicking runs full commitAndClose cleanup chain
    controller.open({enter: true});
    assert.equal(quickEnter.hidden, false);
    assert.equal(document.getElementById('welcome').inert, true);
    assert.equal(document.getElementById('welcome-actions').hidden, true);

    quickEnter.onclick();
    quickEnter.onclick();

    assert.equal(document.getElementById('character-editor').hidden, true);
    assert.equal(document.getElementById('welcome').inert, false);
    assert.equal(document.getElementById('welcome-actions').hidden, false);
    assert.equal(document.getElementById('world').inert, false);
    assert.deepEqual(calls, [
      'disconnect',
      'stop',
      ['dispose', {deferred: true}],
      ['confirm', {enter: true, spawnId: 'wuyi'}],
    ]);

    // creationConfirmed blocks re-open
    controller.open({enter: true});
    assert.equal(document.getElementById('character-editor').hidden, true);
  });
}
