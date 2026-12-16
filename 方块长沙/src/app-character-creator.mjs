
import {decodePlayerAppearance, normalizePlayerAppearance, PLAYER_APPEARANCE_OPTIONS} from './player-appearance.mjs';
import {t} from './i18n.mjs';
import {CHARACTER_PREVIEW_ACTIONS, CHARACTER_V2_OPTIONS,
  createCharacterCreationSession, createCharacterIdentityPreview} from './character-creator-v2.mjs';
import {BODY_MORPH_DEFAULTS, CHARACTER_COLOR_SLOTS, decodeDecalPixels, encodeDecalPixels} from './character-freedom.mjs';
import {bindPixelEditor, PIXEL_STICKERS, rgbBytes, rgbHex} from './character-pixel-editor.mjs';

const tabs = {body: '体型', features: '五官', hair: '发型', wardrobe: '穿搭', colors: '配色', decal: '胸画'};
const axes = {height: '身高', build: '胖瘦', shoulders: '肩宽', head: '头身比', legs: '腿长'};
const inspiration = [
  ['大叔', [170, 65, 20, -5, -35], {hairStyle: 14, hairColor: 10, top: 4}, {mustache: 1}],
  ['阿姨', [158, 35, -20, 10, -20], {hairStyle: 10, glasses: 1, top: 5, shirtColor: 2}, {}],
  ['壮汉', [188, 55, 95, -20, 5], {hairStyle: 3, top: 1}, {faceShape: 0}],
  ['娇小', [148, -35, -45, 40, -15], {hairStyle: 15, top: 1, shoes: 7}, {}],
  ['高瘦', [202, -80, -25, -55, 90], {hairStyle: 6, top: 9, bottoms: 1}, {}],
  ['搞怪', [155, 85, 75, 100, -95], {hairStyle: 11, shirtColor: 5, bottoms: 4}, {}],
];
const cardGroups = {
  features: {faceShape: '脸型', eyeShape: '眼型', eyeSpacing: '眼距', browShape: '眉形',
    mouthShape: '嘴型', blush: '腮红', freckles: '雀斑', mustache: '小胡子'},
  hair: {hairStyle: '发型'},
  wardrobe: {top: '上装', bottoms: '下装', shoes: '鞋款', glasses: '眼镜',
    hat: '帽子', backpack: '背包', earrings: '耳饰'},
};
const slotNames = ['肤色', '发色', '瞳色', '上衣色', '饰边', '裤色', '鞋色', '帽色', '包色'];
const hex = value => '#' + value.toString(16).padStart(6, '0').toUpperCase();
const enumColors = {
  skin: ['skinTone', [...PLAYER_APPEARANCE_OPTIONS.skinTone, 0xf1b294, 0xa06946]],
  hair: ['hairColor', [...PLAYER_APPEARANCE_OPTIONS.hairColor, 0x702d42, 0x344267, 0xaf5530, 0x55483e, 0xb6b8c4, 0x965964]],
  iris: ['irisColor', [0x28292b, 0xad711f, 0x607447, 0x623923, 0x477393, 0x73787b]],
  shirt: ['shirtColor', PLAYER_APPEARANCE_OPTIONS.shirtColor],
};
const pantsColors = [0x35475b, 0x25262e, 0x6e7459, 0x343c45, 0x7092ab, 0x626566, 0xa38459, 0x586178];
const shoeColors = [0x24272a, 0xeee1cc, 0x445142, 0x21414b, 0xe1ece8, 0x634135, 0x6d5c42, 0xc66b50];
const swatches = ['#F35649', '#FF9B36', '#FFDA83', '#85C276', '#5CA8AB', '#4D88B2',
  '#8E81B0', '#EE557D', '#F7F3ED', '#28292B', '#9B6A52', '#000000'];
const pickerTools = {pen: '铅笔', eraser: '橡皮', picker: '吸管', fill: '填充'};
const views = [['character-face', '正脸', 0, 'face'], ['character-full', '3/4', 32, 'full'],
  ['character-side', '侧面', 90, 'full'], ['character-back', '背面', 180, 'full']];
const actionNames = ['站立', '步行', '轻跑', '骑行', '挥手'];
const validHex = /^#[0-9a-f]{6}$/i;

export function readPlayerAppearance(value) {
  if (typeof value === 'string') return decodePlayerAppearance(value);
  if ((value?.version !== undefined && value.version !== 1) ||
      (value?.schemaVersion !== undefined && value.schemaVersion !== 1)) return normalizePlayerAppearance();
  const alias = value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, 'eyeStyle')?.value : undefined;
  if (Number.isInteger(alias) && PLAYER_APPEARANCE_OPTIONS.eyeShape[alias] !== undefined && !Object.hasOwn(value, 'eyeShape')) {
    return normalizePlayerAppearance({...value, eyeShape: alias});
  }
  return normalizePlayerAppearance(value);
}

function baseColor(identity, slot) {
  if (enumColors[slot]) {
    const [field, colors] = enumColors[slot];
    return hex(colors[identity[field]]);
  }
  if (slot === 'bottoms') return hex(pantsColors[identity.bottoms]);
  if (slot === 'shoes') return hex(shoeColors[identity.shoes]);
  return identity.customColors?.shirt ?? hex(PLAYER_APPEARANCE_OPTIONS.shirtColor[identity.shirtColor]);
}

export function bindCharacterCreator({document, getAppearance, onConfirm, isNewSave = () => true,
  previewFactory = createCharacterIdentityPreview, observeSize = callback => new ResizeObserver(callback)}) {
  const $ = id => document.getElementById(id);
  const welcome = $('welcome'), actions = $('welcome-actions'), editor = $('character-editor');
  const trigger = $('character-edit'), canvas = $('character-canvas'), world = $('world');
  const status = $('character-preview-status'), options = $('character-options');
  const tabBar = $('character-tabs'), header = $('character-toolbar');
  const localized = [], ariaLabels = [], panelMap = new Map(), cardControls = [], morphControls = [];
  const previewControls = [], actionControls = [], viewControls = [], colorTabs = [], historyControls = [];
  const recents = [];
  let session, preview, observer, worldWasInert, enterOnConfirm, activeTab, returnView, drag, editing;
  let activeSlot = 'shirt', pixelColor = swatches[0], activeTool = 'pen';

  function element(tag, parent, caption) {
    const node = document.createElement(tag);
    if (caption) localized.push([node, caption]);
    parent.append(node);
    return node;
  }

  function label(node, caption, attribute = 'aria-label') {
    ariaLabels.push([node, caption, attribute]);
    return node;
  }

  function button(parent, caption, action, id) {
    const node = element('button', parent, caption);
    node.type = 'button';
    if (id) node.id = id;
    node.onclick = action;
    return node;
  }

  const pressed = (node, state) => node.setAttribute('aria-pressed', String(state));
  const group = (parent, className) => {
    const node = element('div', parent);
    node.className = className;
    return node;
  };
  function heading(parent, caption) {
    return element('h3', parent, caption);
  }

  const nicknameLabel = element('label', header);
  element('span', nicknameLabel, '昵称（选填）');
  const nickname = element('input', nicknameLabel);
  nickname.id = 'character-nickname';
  nickname.type = 'text';
  nickname.autocomplete = 'off';
  nickname.setAttribute('aria-describedby', 'character-nickname-status');
  const feedback = element('small', nicknameLabel);
  feedback.id = 'character-nickname-status';
  feedback.setAttribute('aria-live', 'polite');
  let nicknameError = '';
  function clearNicknameFeedback() {
    nicknameError = feedback.textContent = '';
    nickname.setAttribute('aria-invalid', 'false');
  }

  nickname.onchange = updateNickname;
  nickname.addEventListener('input', clearNicknameFeedback);

  function updateNickname() {
    if (!session) return false;
    clearNicknameFeedback();
    if (nickname.value === session.identity.nickname) return true;
    const result = nickname.value === '' ? session.clearNickname() : session.setNickname(nickname.value);
    if (result.ok) {
      nickname.value = session.identity.nickname;
      syncHistory();
      return true;
    }
    nicknameError = result.code === 'NICKNAME_TOO_LONG'
      ? '昵称最多 12 个字。' : '请输入文字或数字，可用空格、间隔号、连字符或下划线分隔。';
    feedback.textContent = t(nicknameError);
    nickname.setAttribute('aria-invalid', 'true');
    return false;
  }

  function addHistory(parent) {
    const undo = button(parent, '撤销', () => travelHistory('undo'));
    const redo = button(parent, '重做', () => travelHistory('redo'));
    historyControls.push({undo, redo});
  }

  addHistory(group(header, 'workshop-history'));
  label(tabBar, '造型分类');
  tabBar.setAttribute('role', 'tablist');
  const tabKeys = Object.keys(tabs);
  for (const [index, key] of tabKeys.entries()) {
    const tab = button(tabBar, tabs[key], () => selectTab(key), 'character-tab-' + key);
    const panel = element('section', options);
    panel.id = 'character-panel-' + key;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    tab.addEventListener('keydown', event => {
      const destination = ({
        ArrowLeft: (index + tabKeys.length - 1) % tabKeys.length,
        ArrowRight: (index + 1) % tabKeys.length, Home: 0, End: tabKeys.length - 1,
      })[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      selectTab(tabKeys[destination]);
      panelMap.get(tabKeys[destination]).tab.focus();
    });
    panelMap.set(key, {tab, panel});
  }
  const body = panelMap.get('body').panel;
  heading(body, '起手灵感');
  const inspirationGrid = group(body, 'workshop-inspiration');
  for (const [name, values, look, faceLook] of inspiration) {
    const card = button(inspirationGrid, null, () => {
      const patch = {...look, bodyMorph: Object.fromEntries(Object.keys(axes).map((axis, i) => [axis, values[i]]))};
      if (!session.isLocked('faceShape')) Object.assign(patch, faceLook);
      if (name === '搞怪') patch.pixelDecal = encodeDecalPixels(PIXEL_STICKERS[0].pixels());
      apply(session.updateEdit(patch), {reloadPixels: Boolean(patch.pixelDecal)});
    });
    const silhouette = element('span', card);
    silhouette.className = 'workshop-silhouette';
    silhouette.setAttribute('aria-hidden', 'true');
    silhouette.style.setProperty('--stature', String(values[0] / 190));
    silhouette.style.setProperty('--width', String(1 + (values[1] + values[2]) / 390));
    silhouette.style.setProperty('--head', String(1 + values[3] / 390));
    element('span', card, name);
  }
  heading(body, '比例');
  for (const [axis, caption] of Object.entries(axes)) {
    const row = group(body, 'workshop-axis');
    const title = element('label', row, caption);
    const input = element('input', row);
    input.id = 'character-' + axis;
    title.htmlFor = input.id;
    input.type = 'range';
    input.min = axis === 'height' ? '145' : '-100';
    input.max = axis === 'height' ? '205' : '100';
    const value = element('output', row);
    value.setAttribute('for', input.id);
    value.setAttribute('aria-live', 'off');
    const reset = button(row, '恢复', () => apply(session.resetOption('bodyMorph.' + axis)));
    label(reset, caption + '恢复');
    bindContinuous(input, () => ({bodyMorph: {[axis]: Number(input.value)}}));
    morphControls.push({axis, input, value});
  }

  const faceLocked = element('p', panelMap.get('features').panel, '五官与肤色在角色创建后固定。');
  faceLocked.className = 'workshop-notice';
  for (const [tab, fields] of Object.entries(cardGroups)) {
    const panel = panelMap.get(tab).panel;
    for (const [field, caption] of Object.entries(fields)) {
      heading(panel, caption);
      const row = group(panel, 'workshop-cards');
      CHARACTER_V2_OPTIONS[field].forEach((name, index) => {
        const card = button(row, null, () => apply(session.setOption(field, index)), 'character-' + field + '-' + index);
        if (field === 'hairStyle' || field === 'top') {
          const thumb = element('span', card);
          thumb.className = 'workshop-sample ' + (field === 'hairStyle' ? 'sample-hair' : 'sample-shirt');
          thumb.setAttribute('aria-hidden', 'true');
          thumb.style.setProperty('--variant', String(index));
        }
        element('span', card, name);
        cardControls.push({field, index, card});
      });
    }
  }

  const colors = panelMap.get('colors').panel;
  const colorParts = group(colors, 'workshop-color-parts');
  for (const [index, slot] of CHARACTER_COLOR_SLOTS.entries()) {
    const control = button(colorParts, slotNames[index], () => {
      finishEdit();
      activeSlot = slot;
      syncColors(session.identity);
    });
    colorTabs.push({slot, control});
  }
  const colorLocked = element('p', colors, '此部位已锁定');
  colorLocked.className = 'workshop-notice';
  heading(colors, '原色');
  const originalColors = group(colors, 'workshop-swatches');
  const originals = Array.from({length: 12}, (_, index) => button(originalColors, null, () => {
    const field = enumColors[activeSlot]?.[0];
    const result = field ? session.setOption(field, index) : session.updateEdit({customColors: {[activeSlot]: null}});
    apply(result);
  }));
  heading(colors, '常用色');
  const common = group(colors, 'workshop-swatches');
  const commonButtons = swatches.map(value => makeSwatch(common, value, () => commitColor(value)));
  heading(colors, '最近使用');
  const recent = group(colors, 'workshop-swatches');
  const recentEmpty = element('span', recent, '暂无记录');
  const recentButtons = Array.from({length: 8}, (_, index) => button(recent, null, () => commitColor(recents[index])));
  const colorRow = group(colors, 'workshop-color-fields');
  const native = colorField(colorRow, '取色', 'color');
  const hexField = colorField(colorRow, 'HEX', 'text');
  hexField.maxLength = 7;
  hexField.spellcheck = false;
  const channels = ['R', 'G', 'B'].map(channel => {
    const input = colorField(colorRow, channel, 'number');
    input.min = '0';
    input.max = '255';
    input.inputMode = 'numeric';
    return input;
  });
  hexField.onchange = () => {
    const value = hexField.value.trim().toUpperCase();
    if (validHex.test(value)) commitColor(value);
    hexField.value = session.identity.customColors?.[activeSlot] ?? baseColor(session.identity, activeSlot);
  };
  for (const input of channels) {
    input.onchange = () => {
      const rgb = channels.map(channel => channel.valueAsNumber);
      if (rgb.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) commitColor(rgbHex(rgb));
      else syncColors(session.identity);
    };
  }
  bindContinuous(native, () => ({customColors: {[activeSlot]: native.value.toUpperCase()}}), () => native.value.toUpperCase());
  button(colors, '恢复本项', () => {
    const field = enumColors[activeSlot]?.[0] ?? 'customColors.' + activeSlot;
    apply(session.resetOption(field));
  }, 'character-color-reset');

  function colorField(parent, caption, type) {
    const field = element('label', parent);
    element('span', field, caption);
    const input = element('input', field);
    input.type = type;
    return input;
  }

  function paintSwatch(node, color, caption = color) {
    node.style.setProperty('--swatch', color);
    node.setAttribute('aria-label', caption);
    node.title = caption;
  }

  function makeSwatch(parent, value, select) {
    const control = button(parent, null, select);
    paintSwatch(control, value);
    return control;
  }

  function rememberColor(value) {
    const index = recents.indexOf(value);
    if (index >= 0) recents.splice(index, 1);
    recents.unshift(value);
    if (recents.length > 8) recents.pop();
  }

  function commitColor(value) {
    const result = session.updateEdit({customColors: {[activeSlot]: value}});
    if (result.changed) rememberColor(value);
    apply(result);
  }

  function syncColors(identity, source) {
    const custom = identity.customColors?.[activeSlot];
    const current = custom ?? baseColor(identity, activeSlot);
    const locked = session.isLocked(activeSlot);
    colorLocked.hidden = !locked;
    for (const {slot, control} of colorTabs) pressed(control, slot === activeSlot);
    const [field, values] = enumColors[activeSlot] ?? [];
    originals.forEach((node, index) => {
      node.hidden = index >= (values?.length ?? 1);
      if (node.hidden) return;
      node.disabled = locked;
      paintSwatch(node, values ? hex(values[index]) : baseColor(identity, activeSlot),
        field ? t(CHARACTER_V2_OPTIONS[field][index]) : t('使用原色'));
      pressed(node, !custom && (!field || identity[field] === index));
    });
    commonButtons.forEach((node, index) => {
      node.disabled = locked;
      pressed(node, custom === swatches[index]);
    });
    recentEmpty.hidden = !!recents.length;
    recentButtons.forEach((node, index) => {
      node.hidden = !recents[index];
      node.disabled = locked;
      if (recents[index]) paintSwatch(node, recents[index]);
      pressed(node, Boolean(custom && custom === recents[index]));
    });
    if (source !== native) native.value = current;
    if (document.activeElement !== hexField || source === native) hexField.value = current;
    rgbBytes(current).forEach((value, index) => { channels[index].value = String(value); });
    for (const input of [native, hexField, ...channels, $('character-color-reset')]) input.disabled = locked;
  }

  const decal = panelMap.get('decal').panel;
  const toolRow = group(decal, 'workshop-pixel-tools');
  const toolControls = Object.entries(pickerTools).map(([id, name]) => [id, button(toolRow, name, () => selectTool(id))]);
  const pixelSettings = group(decal, 'workshop-pixel-settings');
  const pixelPicker = colorField(pixelSettings, '画笔颜色', 'color');
  const zoom = button(pixelSettings, '放大', () => {
    const expanded = boardScroll.classList.toggle('is-zoomed');
    pan.hidden = !expanded;
    boardScroll.classList.remove('is-panning');
    pressed(pan, false);
    pressed(zoom, expanded);
    zoom.textContent = t(expanded ? '缩小' : '放大');
  });
  const pan = button(pixelSettings, '平移', () => {
    pixel.cancel();
    pressed(pan, boardScroll.classList.toggle('is-panning'));
  });
  pan.hidden = true;
  pressed(zoom, false);
  const pixelHistory = group(pixelSettings, 'workshop-history');
  button(pixelHistory, '清空', () => pixel.replace());
  addHistory(pixelHistory);
  const artArea = group(decal, 'workshop-art');
  const boardScroll = group(artArea, 'workshop-board-scroll');
  const board = group(boardScroll, 'workshop-board');
  const pixelCanvas = label(element('canvas', board), '胸画画板。方向键移动，空格绘制。');
  pixelCanvas.id = 'character-pixel-canvas';
  pixelCanvas.tabIndex = 0;
  const pixelCursor = element('span', board);
  pixelCursor.className = 'workshop-pixel-cursor';
  pixelCursor.setAttribute('aria-hidden', 'true');
  const stickerRow = group(artArea, 'workshop-stickers');
  for (const sticker of PIXEL_STICKERS) {
    const iconButton = button(stickerRow, null, () => pixel.replace(sticker.pixels()));
    const icon = element('canvas', iconButton);
    icon.width = icon.height = 16;
    icon.setAttribute('aria-hidden', 'true');
    const context = icon.getContext('2d');
    if (context) {
      const image = context.createImageData(16, 16);
      image.data.set(sticker.pixels());
      context.putImageData(image, 0, 0);
    }
    element('span', iconButton, sticker.name);
  }
  const pixel = bindPixelEditor({
    canvas: pixelCanvas,
    onLive: bytes => updatePreview(() => preview?.updateDecal?.(bytes)),
    onCommit: bytes => apply(session.updateEdit({pixelDecal: encodeDecalPixels(bytes) || null}), {visual: false}),
    onPick: color => { setPixelColor(color); selectTool('pen'); },
  });
  pixelPicker.oninput = () => {
    setPixelColor(pixelPicker.value.toUpperCase());
    if (activeTool === 'picker' || activeTool === 'eraser') selectTool('pen');
  };

  function selectTool(id) {
    activeTool = id;
    pixel.setTool(id);
    for (const [tool, node] of toolControls) pressed(node, tool === id);
  }

  function setPixelColor(value) {
    pixelColor = value;
    pixelPicker.value = value;
    pixel.setColor(value);
  }

  function loadPixels(identity) {
    pixel.setPixels(identity.pixelDecal ? decodeDecalPixels(identity.pixelDecal.rgba) : null);
  }

  for (const [id, caption, angle, view] of views) {
    const control = $(id);
    localized.push([control, caption]);
    control.onclick = () => setView(view, angle);
    viewControls.push({control, angle, view});
    previewControls.push(control);
  }
  const actionRow = $('character-actions-preview');
  label(actionRow, '试演动作');
  CHARACTER_PREVIEW_ACTIONS.forEach((id, index) => {
    const control = button(actionRow, actionNames[index], () => {
      if (!session?.setAction(id)) return;
      if (id !== 'idle' && session.preview.view !== 'full') setView('full', session.preview.angle);
      updatePreview(() => preview?.setAction?.(id));
      syncPreviewButtons();
    });
    actionControls.push({control, id});
    previewControls.push(control);
  });
  label(canvas, '人物外观预览');
  label($('character-views'), '预览角度');
  localized.push([status, '预览暂不可用，仍可选择外观。'], [$('character-cancel'), '取消修改']);

  function showAngle(angle) {
    session.setAngle(angle);
    updatePreview(() => preview?.setAngle?.(session.preview.angle));
    syncPreviewButtons();
  }

  function setView(view, angle) {
    session.setView(view);
    updatePreview(() => preview?.setView(view));
    showAngle(angle);
  }

  function syncPreviewButtons() {
    const state = session.preview;
    for (const {control, view, angle} of viewControls) pressed(control, state.view === view && state.angle === angle);
    for (const {control, id} of actionControls) pressed(control, state.action === id);
  }

  canvas.addEventListener('pointerdown', event => {
    if (!preview || drag || event.isPrimary === false || event.button !== 0) return;
    drag = {id: event.pointerId, x: event.clientX, angle: session.preview.angle};
    canvas.setPointerCapture(drag.id);
  });
  canvas.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) showAngle(drag.angle + (event.clientX - drag.x) * .55);
  });
  function stopRotation() {
    const id = drag?.id;
    drag = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => { if (drag?.id === event.pointerId) stopRotation(); });
  }

  function selectTab(key) {
    if (activeTab === key) return;
    finishEdit();
    pixel.cancel();
    stopRotation();
    const focusView = key === 'features' ? 'face' : key === 'decal' ? 'chest' : null;
    if (focusView) {
      returnView ??= session.preview;
      session.setAction('idle');
      updatePreview(() => preview?.setAction?.('idle'));
      setView(focusView, 0);
    } else if (returnView) {
      const {view, angle, action} = returnView;
      returnView = undefined;
      session.setAction(action);
      setView(view, angle);
      updatePreview(() => preview?.setAction?.(action));
    }
    activeTab = key;
    for (const [id, {tab, panel}] of panelMap) {
      const selected = id === key;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
    options.scrollTop = 0;
  }

  function bindContinuous(input, patch, recentColor) {
    const rangeKey = key => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);
    let keyboardEditing = false;
    if (input.type === 'range') {
      input.addEventListener('keydown', event => { if (rangeKey(event.key)) keyboardEditing = true; });
      input.addEventListener('keyup', event => {
        if (!rangeKey(event.key)) return;
        keyboardEditing = false;
        if (editing?.input === input) finishEdit();
      });
    }
    input.oninput = () => {
      if (!session) return;
      if (editing?.input !== input) {
        finishEdit();
        session.beginEdit();
        editing = {input, recentColor};
      }
      apply(session.updateEdit(patch()), {source: input});
    };
    input.onchange = () => {
      if (!session) return;
      // Native pickers can emit only change. Held range keys commit together on release.
      if (editing?.input !== input) input.oninput();
      if (!keyboardEditing) finishEdit();
    };
    input.addEventListener('blur', () => {
      keyboardEditing = false;
      if (editing?.input === input) finishEdit();
    });
    input.addEventListener('pointercancel', () => { if (editing?.input === input) finishEdit(true); });
  }

  function finishEdit(cancel = false) {
    if (!editing) return;
    const {recentColor} = editing;
    editing = undefined;
    const result = session.endEdit({cancel});
    if (result.changed && recentColor) rememberColor(recentColor());
    apply(result, {visual: false});
    if (cancel) updatePreview(() => preview?.setAppearance(session.identity));
  }

  function travelHistory(direction) {
    finishEdit();
    pixel.cancel();
    const prior = session.identity;
    if (!session[direction]()) return;
    const next = session.identity;
    if (nickname.value === prior.nickname) {
      nickname.value = next.nickname;
      clearNicknameFeedback();
    }
    const changedDecal = prior.pixelDecal?.rgba !== next.pixelDecal?.rgba;
    const changedLook = Object.keys({...prior, ...next}).some(field =>
      field !== 'pixelDecal' && field !== 'nickname' && JSON.stringify(prior[field]) !== JSON.stringify(next[field]));
    apply({ok: true, changed: true}, {visual: changedLook, reloadPixels: changedDecal});
    if (changedDecal && !changedLook) {
      updatePreview(() => preview?.updateDecal?.(next.pixelDecal ? decodeDecalPixels(next.pixelDecal.rgba) : null));
    }
  }

  function apply(result, {visual = true, reloadPixels = false, source} = {}) {
    if (!result?.ok) return;
    const identity = session.identity;
    if (reloadPixels) loadPixels(identity);
    syncControls(identity, source);
    if (result.changed && visual) updatePreview(() => preview?.setAppearance(identity));
  }

  function syncHistory() {
    for (const {undo, redo} of historyControls) {
      undo.disabled = !session.canUndo;
      redo.disabled = !session.canRedo;
    }
  }

  function syncControls(identity, source) {
    for (const {axis, input, value} of morphControls) {
      const number = identity.bodyMorph?.[axis] ?? BODY_MORPH_DEFAULTS[axis];
      if (source !== input) input.value = String(number);
      value.textContent = axis === 'height' ? number + ' cm' : (number > 0 ? '+' : '') + number;
    }
    for (const {field, index, card} of cardControls) {
      pressed(card, identity[field] === index);
      card.disabled = session.isLocked(field);
    }
    faceLocked.hidden = !session.isLocked('faceShape');
    syncColors(identity, source);
    syncHistory();
  }

  function newSave() { return typeof isNewSave === 'function' ? isNewSave() : isNewSave; }

  function locale() {
    $('character-title').textContent = t(newSave() ? '创建角色' : '编辑角色');
    $('character-confirm').textContent = t(enterOnConfirm ? '以此造型进城' : '用这个造型');
    for (const [node, caption] of localized) node.textContent = t(caption);
    for (const [node, caption, attribute] of ariaLabels) node.setAttribute(attribute, t(caption));
    zoom.textContent = t(boardScroll.classList.contains('is-zoomed') ? '缩小' : '放大');
    feedback.textContent = t(nicknameError);
    if (session) syncColors(session.identity);
  }

  function releasePreview() {
    observer?.disconnect();
    observer = null;
    preview?.dispose();
    preview = null;
  }

  function previewUnavailable() {
    stopRotation();
    releasePreview();
    canvas.hidden = true;
    status.hidden = false;
    for (const control of previewControls) control.disabled = true;
    if (previewControls.includes(document.activeElement)) panelMap.get(activeTab)?.tab.focus();
  }

  function updatePreview(update) {
    try { update(); } catch { previewUnavailable(); }
  }

  function open({enter = false} = {}) {
    if (session || trigger.disabled || welcome.hidden) return;
    enterOnConfirm = enter;
    const initialPreview = {view: 'full', angle: 32, action: 'idle'};
    session = createCharacterCreationSession({initial: getAppearance(), isNewSave: newSave(), ...initialPreview});
    worldWasInert = world.inert;
    world.inert = true;
    actions.hidden = true;
    editor.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    status.hidden = true;
    canvas.hidden = false;
    for (const control of previewControls) control.disabled = false;
    activeSlot = 'shirt';
    boardScroll.classList.remove('is-zoomed', 'is-panning');
    pan.hidden = true;
    pressed(pan, false);
    pressed(zoom, false);
    setPixelColor(pixelColor);
    selectTool('pen');
    selectTab('body');
    nickname.value = session.identity.nickname;
    clearNicknameFeedback();
    loadPixels(session.identity);
    syncControls(session.identity);
    locale();
    syncPreviewButtons();
    updatePreview(() => {
      preview = previewFactory({canvas, appearance: session.identity, ...initialPreview});
      observer = observeSize(() => updatePreview(() => preview?.resize()));
      observer.observe(canvas);
    });
    panelMap.get('body').tab.focus();
  }

  function close({restoreFocus = true} = {}) {
    if (!session) return;
    pixel.cancel();
    stopRotation();
    session = editing = activeTab = returnView = undefined;
    releasePreview();
    editor.hidden = true;
    actions.hidden = false;
    trigger.setAttribute('aria-expanded', 'false');
    world.inert = worldWasInert;
    if (restoreFocus) (enterOnConfirm ? $('start-button') : trigger).focus();
  }

  trigger.onclick = open;
  $('character-cancel').onclick = () => close();
  $('character-confirm').onclick = () => {
    if (!session) return;
    pixel.cancel();
    finishEdit();
    if (!updateNickname()) {
      nickname.focus();
      return;
    }
    const identity = session.identity;
    close();
    onConfirm(identity, {enter: enterOnConfirm});
  };
  const cancelGestures = () => {
    pixel.cancel();
    stopRotation();
    finishEdit(true);
  };
  document.defaultView?.addEventListener('blur', cancelGestures);
  canvas.addEventListener('webglcontextlost', () => { if (session) previewUnavailable(); });
  welcome.addEventListener('keydown', event => {
    if (!session || event.key === 'Escape') return;
    event.stopPropagation();
    const typing = ['INPUT', 'TEXTAREA'].includes(event.target?.tagName) && event.target.type !== 'range';
    if (!typing && (event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      travelHistory(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo');
    }
  });
  document.addEventListener('keydown', event => {
    if (!session || event.key !== 'Escape' || event.defaultPrevented) return;
    event.stopPropagation();
    event.preventDefault();
    close();
  });
  welcome.addEventListener('keyup', event => { if (session) event.stopPropagation(); });
  locale();
  return {locale, open, close};
}
