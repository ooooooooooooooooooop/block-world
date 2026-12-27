import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { setImmediate as flush } from 'node:timers/promises';
import { createWelcomeEntry } from '../src/app/welcome-entry.mjs';

const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
function slice(from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
}

// Keep the real module and binding caches, opener and click handler.
function fixture(fault) {
  const button = { setAttribute() {}, removeAttribute() {} };
  const creator = {
    opens: 0, visible: false,
    open(options) {
      if (this.visible) return;
      this.visible = true;
      if (fault === 'open') throw new Error('open failed');
      this.options = options;
      this.opens++;
    },
    close() { this.visible = false; },
  };
  const ctx = {
    createWelcomeEntry, welcomeEntryController: null, startup: null,
    savedCharacter: false, newCharacterConfirmed: false,
    pendingStart: null, resumingJourney: false, startingWorld: false, enteringWorld: false,
    characterCreator: null, document: {}, spawnPresets: [], initialSpawnPresetId: '',
    session: { started: false }, appSuspended: true, scheduleEntryModuleWarmup() {},
    $: () => button, t: s => s, setWelcomeBootStatus() {}, toast: s => ctx.messages.push(s),
    messages: [], loads: 0, binds: 0,
    async loadModule() {
      ctx.loads++;
      if (fault === 'load') throw new Error('load failed');
      return { bindCharacterCreator() {
        ctx.binds++;
        if (fault === 'bind') throw new Error('bind failed');
        return creator;
      } };
    },
  };
  vm.runInNewContext([
    slice('let characterCreatorModulePromise=', 'let albumController=')
      .replace("import('./app-character-creator.mjs')", 'loadModule()'),
    slice('const ensureCharacterCreator=()', "window.addEventListener('pagehide',event=>"),
    slice('function bindWelcomeStarts(', 'function syncWelcomeSave('),
    'bindWelcomeStarts();',
  ].join('\n'), ctx);
  return { ctx, button, creator, entry: ctx.welcomeEntryController, recover() { fault = null; } };
}

for (const queued of [false, true]) {
  test(`cancel and reopen creator after ${queued ? 'queued' : 'ready'} click`, async () => {
    const { entry, button, creator } = fixture();
    if (!queued) entry.ready();
    button.onclick();
    if (queued) {
      assert.equal(entry.getState().queued, true);
      entry.ready();
    }
    await flush();
    assert.equal(creator.opens, 1);
    assert.equal(creator.options.enter, true);
    creator.close();
    button.onclick();
    await flush();
    assert.equal(entry.getState().startCount, 2, JSON.stringify(entry.getState()));
    assert.equal(creator.opens, 2);
    assert.equal(entry.getState().phase, 'ready');
  });
}

for (const fault of ['load', 'bind', 'open']) {
  test(`creator ${fault} failure allows direct retry`, async () => {
    const { ctx, entry, button, creator, recover } = fixture(fault);
    entry.ready();
    button.onclick();
    await flush();
    assert.equal(entry.getState().phase, 'failed');
    assert.equal(button.disabled, false);
    assert.equal(creator.visible, false);
    assert.match(ctx.messages.at(-1), /重试/);
    recover();
    button.onclick();
    await flush();
    assert.equal(creator.opens, 1);
    assert.equal(ctx.loads, fault === 'load' ? 2 : 1);
    assert.equal(ctx.binds, fault === 'bind' ? 2 : 1);
    assert.equal(entry.getState().phase, 'ready');
  });
}

for (const [name, prefix] of [['prepareCharacter', '{onCreated}'], ['enterSelected', '{onCreated:']]) {
  test(`${name} handles a rejected creator without leaving the welcome page inert`, async () => {
    const { ctx, button, creator } = fixture('open');
    ctx.onCreated = () => {};
    const call = slice('void openCharacterCreator(' + prefix, '\n');
    vm.runInNewContext(call, ctx);
    await flush();
    assert.equal(button.disabled, false);
    assert.equal(creator.visible, false);
    assert.match(ctx.messages.at(-1), /重试/);
  });
}

for (const [branch, flag] of [['continueJourney', 'resumingJourney'], ['start', 'startingWorld']]) {
  test(`${branch} keeps world entry disabled through completion`, async () => {
    const { ctx, entry, button, creator } = fixture();
    const run = Promise.withResolvers();
    ctx.savedCharacter = branch === 'continueJourney';
    ctx.newCharacterConfirmed = !ctx.savedCharacter;
    ctx[branch] = () => {
      ctx[flag] = button.disabled = true;
      return run.promise;
    };
    entry.ready();
    button.onclick();
    await flush();
    assert.equal(button.disabled, true);
    assert.equal(entry.getState().starting, true);
    run.resolve();
    await flush();
    assert.equal(entry.getState().phase, 'ready');
    assert.equal(button.disabled, true);
    assert.equal(creator.opens, 0);
  });
}
