
import {decodePlayerAppearance, normalizePlayerAppearance, PLAYER_APPEARANCE_OPTIONS} from './player-appearance.mjs';
import {getLocale, t} from './i18n.mjs';
import {formatSpawnLabel, pickSpawnPreset, resolveSpawnPresets} from './spawn-presets.mjs';
import {CHARACTER_V2_OPTIONS, validateCharacterNickname,
  createCharacterCreationSession, createCharacterIdentityPreview} from './character-creator-v2.mjs';
import {BODY_MORPH_DEFAULTS, decodeDecalPixels, encodeDecalPixels} from './character-freedom.mjs';
import {bindPixelEditor, PIXEL_STICKERS, rgbBytes, rgbHex} from './character-pixel-editor.mjs';

const tabs = {body: '身材', features: '五官', hair: '发型', wardrobe: '穿搭', decal: '涂鸦'};
const axes = {height: '身高', build: '胖瘦', shoulders: '肩宽', head: '头大小', legs: '腿长'};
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
const slotNames = {skin: '肤色', hair: '发色', iris: '瞳色', shirt: '上衣色',
  trim: '饰边', bottoms: '裤色', shoes: '鞋色', hat: '帽色', bag: '包色'};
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
const actionNames = {idle: '站立', walk: '步行', run: '轻跑', wave: '挥手'};
const actionOrder = Object.keys(actionNames);
const names = ['湘江晚风', '橘洲听雨', '坡子街食客', '五一漫步者', '岳麓青衫'];
const topSilhouettes = [
  {id: 'crewneck', clipPath: 'polygon(30% 12%,42% 24%,58% 24%,70% 12%,98% 30%,90% 58%,74% 52%,74% 96%,26% 96%,26% 52%,10% 58%,2% 30%)', background: 'linear-gradient(135deg,#5a94bc 0%,#497fa5 100%)'},
  {id: 'baseball-jacket', clipPath: 'polygon(30% 10%,44% 22%,56% 22%,70% 10%,98% 28%,96% 86%,78% 86%,76% 96%,24% 96%,22% 86%,4% 86%,2% 28%)', background: 'linear-gradient(90deg,#e4d9c8 0 24%,#4d6f9e 24% 48%,#f1e7d5 48% 52%,#4d6f9e 52% 76%,#e4d9c8 76% 100%)'},
  {id: 'fishing-vest', clipPath: 'polygon(26% 8%,40% 8%,50% 42%,60% 8%,74% 8%,82% 32%,80% 96%,20% 96%,18% 32%)', background: 'linear-gradient(180deg,#7b8b68 0 58%,#596848 58% 72%,#7b8b68 72% 100%)'},
  {id: 'cycling-jersey', clipPath: 'polygon(33% 8%,45% 18%,55% 18%,67% 8%,96% 24%,88% 52%,73% 46%,71% 96%,29% 96%,27% 46%,12% 52%,4% 24%)', background: 'linear-gradient(180deg,#4ea39d 0 38%,#f3e6bd 38% 56%,#3d8280 56% 100%)'},
  {id: 'stand-collar', clipPath: 'polygon(34% 2%,66% 2%,72% 14%,98% 30%,95% 88%,76% 88%,76% 96%,24% 96%,24% 88%,5% 88%,2% 30%,28% 14%)', background: 'linear-gradient(90deg,#526a82 0 47%,#e9dec0 47% 53%,#526a82 53% 100%)'},
  {id: 'hoodie', clipPath: 'polygon(32% 0%,68% 0%,74% 16%,99% 32%,96% 88%,78% 88%,78% 96%,22% 96%,22% 88%,4% 88%,1% 32%,26% 16%)', background: 'linear-gradient(180deg,#7a8fa6 0 22%,#597997 22% 66%,#445f7a 66% 84%,#597997 84% 100%)'},
  {id: 'plaid-shirt', clipPath: 'polygon(28% 6%,44% 22%,56% 22%,72% 6%,98% 28%,94% 84%,76% 84%,76% 96%,24% 96%,24% 84%,6% 84%,2% 28%)', background: 'repeating-linear-gradient(0deg,rgba(255,255,255,.22) 0 2px,transparent 2px 6px),repeating-linear-gradient(90deg,rgba(35,45,60,.32) 0 2px,transparent 2px 6px),#a85c62'},
  {id: 'apron', clipPath: 'polygon(32% 4%,40% 4%,40% 24%,60% 24%,60% 4%,68% 4%,70% 44%,92% 48%,92% 58%,74% 58%,78% 98%,22% 98%,26% 58%,8% 58%,8% 48%,30% 44%)', background: 'linear-gradient(180deg,#8d6e54 0 54%,#e8dbc2 54% 72%,#8d6e54 72% 100%)'},
  {id: 'striped-knit', clipPath: 'polygon(30% 10%,43% 22%,57% 22%,70% 10%,98% 28%,94% 88%,76% 88%,76% 96%,24% 96%,24% 88%,6% 88%,2% 28%)', background: 'repeating-linear-gradient(180deg,#d8ccb8 0 3px,#536d85 3px 7px)'},
  {id: 'windbreaker', clipPath: 'polygon(30% 6%,44% 18%,56% 18%,70% 6%,98% 26%,96% 86%,80% 86%,84% 98%,16% 98%,20% 86%,4% 86%,2% 26%)', background: 'linear-gradient(115deg,#4f7996 0 48%,#c98562 48% 100%)'},
];
const tabSlot = {body: 'skin', features: 'iris', hair: 'hair'};
const wardrobe = {shirt: ['上衣', ['top']], trim: ['饰边', ['glasses', 'earrings']],
  bottoms: ['下装', ['bottoms']], shoes: ['鞋', ['shoes']], hat: ['帽', ['hat']], bag: ['包', ['backpack']]};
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
  spawnPresets, initialSpawnId = 'random', cityName,
  previewFactory = createCharacterIdentityPreview, observeSize = callback => new ResizeObserver(callback)}) {
  const $ = id => document.getElementById(id);
  const welcome = $('welcome'), actions = $('welcome-actions'), editor = $('character-editor');
  const canvas = $('character-canvas'), world = $('world');
  const status = $('character-preview-status'), options = $('character-options');
  const tabBar = $('character-tabs'), header = $('character-toolbar');
  const localized = [], ariaLabels = [], panelMap = new Map(), cardControls = [], morphControls = [];
  const historyControls = [];
  const resident = $('character-resident'), drawer = $('character-drawer'), settings = $('settings-panel');
  const next = $('character-next'), adjust = $('character-adjust');
  let session, preview, observer, worldWasInert, settingsWasInert, enterOnConfirm, activeTab, returnView, drag, editing;
  let activeSlot = 'skin', outfitSlot = 'shirt', pixelColor = swatches[0], activeTool = 'pen';
  let creationConfirmed = false;
  let nameView, landingDate, afterConfirm, lastLook = -1;
  let nicknameTouched = false;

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

  function icon(parent, glyph, caption, action, id, visibleLabel) {
    const node = button(parent, null, action, id);
    node.className = 'workshop-icon';
    if (visibleLabel) {
      const glyphSpan = element('span', node);
      glyphSpan.className = 'workshop-icon-glyph';
      glyphSpan.textContent = glyph;
      glyphSpan.setAttribute('aria-hidden', 'true');
      const textSpan = element('span', node, visibleLabel);
      textSpan.className = 'workshop-icon-label';
      node.style.display = 'inline-flex';
      node.style.alignItems = 'center';
      node.style.justifyContent = 'center';
      node.style.gap = '4px';
      node.style.width = 'auto';
      node.style.padding = '0 10px';
      node.style.borderRadius = '999px';
      node.style.fontSize = '13px';
      node.style.whiteSpace = 'nowrap';
      node.setAttribute('data-labeled-icon', 'true');
    } else {
      node.textContent = glyph;
    }
    label(node, caption);
    label(node, caption, 'title');
    return node;
  }

  const nameField = $('character-name-field');
  const nicknameLabel = element('label', nameField, '给自己起个名字');
  nicknameLabel.htmlFor = 'character-nickname';
  const nameRow = group(nameField, 'resident-name-row');
  const nickname = element('input', nameRow);
  nickname.id = 'character-nickname';
  nickname.type = 'text';
  nickname.autocomplete = 'off';
  nickname.required = true;
  nickname.setAttribute('aria-describedby', 'character-nickname-status');
  label(nickname, '输入你的名字', 'placeholder');
  const nameDice = icon(nameRow, '🎲', '试个长沙昵称', () => {
    const choices = names.filter(name => name !== nickname.value);
    nickname.value = choices[Math.floor(Math.random() * choices.length)];
    syncNickname();
  }, 'character-name-random');
  const nameMeta = group(nameField, 'resident-name-meta');
  const feedback = element('small', nameMeta);
  feedback.id = 'character-nickname-status';
  feedback.setAttribute('role', 'alert');
  feedback.setAttribute('aria-live', 'polite');
  const count = element('span', nameMeta);
  nickname.addEventListener('input', () => { nicknameTouched = true; syncNickname(true); });
  nickname.addEventListener('blur', () => {
    if (!nickname.value.trim()) {
      nicknameTouched = true;
      syncNickname(true);
    }
  });

  function syncNickname(showRequired = false) {
    const value = nickname.value;
    const trimmed = value.trim();
    const result = validateCharacterNickname(value);
    count.textContent = [...trimmed].length + ' / 12';
    const messages = {NICKNAME_REQUIRED: '请先给自己起个名字', NICKNAME_TOO_LONG: '昵称最多 12 个字。',
      NICKNAME_CHARACTERS: '请输入文字或数字，可用空格、间隔号、连字符或下划线分隔。'};
    const isEmpty = trimmed.length === 0;
    const code = isEmpty ? 'NICKNAME_REQUIRED' : result.code;
    const ok = !isEmpty && result.ok;
    const invalid = !nickname.disabled && !ok && (showRequired || nicknameTouched || code !== 'NICKNAME_REQUIRED');
    feedback.textContent = invalid ? t(messages[code]) : '';
    feedback.setAttribute('data-visible', String(invalid));
    nickname.setAttribute('aria-invalid', String(invalid));
    if (invalid) nickname.setAttribute('aria-errormessage', 'character-nickname-status');
    else if (typeof nickname.removeAttribute === 'function') nickname.removeAttribute('aria-errormessage');
    return ok;
  }

  function addHistory(parent) {
    const undo = button(parent, '撤销', () => travelHistory('undo'));
    const redo = button(parent, '重做', () => travelHistory('redo'));
    historyControls.push({undo, redo});
  }

  icon(header, '🎲', '随机造型', randomizeLook, 'character-random', '随机');
  const undo = icon(header, '↩', '撤销', () => travelHistory('undo'), 'character-undo', '撤销');
  historyControls.push({undo});
  const actionButton = icon(header, '▶', '切换动作', cycleAction, 'character-action', '动作');

  function randomizeLook() {
    if (!session) return;
    finishEdit();
    pixel.cancel();
    lastLook = (lastLook + 1 + Math.floor(Math.random() * (inspiration.length - 1))) % inspiration.length;
    const [name, values, look, faceLook] = inspiration[lastLook];
    const patch = {...look, bodyMorph: Object.fromEntries(Object.keys(axes).map((axis, i) => [axis, values[i]])),
      customColors: {hair: null, shirt: null}};
    if (!session.isLocked('faceShape')) Object.assign(patch, faceLook);
    if (name === '搞怪' && !session.identity.pixelDecal) patch.pixelDecal = encodeDecalPixels(PIXEL_STICKERS[0].pixels());
    apply(session.updateEdit(patch), {reloadPixels: Boolean(patch.pixelDecal)});
  }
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
  const lockedNotices = [body, panelMap.get('features').panel].map(panel => {
    const notice = element('p', panel, '五官与肤色在创建后已定型');
    notice.className = 'workshop-notice';
    return notice;
  });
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
    bindContinuous(input, () => ({bodyMorph: {[axis]: Number(input.value)}}));
    morphControls.push({axis, input, value});
  }

  const outfit = panelMap.get('wardrobe').panel;
  const outfitBar = group(outfit, 'workshop-color-parts');
  const outfitParts = Object.entries(wardrobe).map(([slot, [caption]]) =>
    [slot, button(outfitBar, caption, () => selectOutfit(slot), 'character-clothes-' + slot)]);
  const outfitRows = new Map();
  for (const [tab, fields] of Object.entries(cardGroups)) {
    const panel = panelMap.get(tab).panel;
    for (const [field, caption] of Object.entries(fields)) {
      const container = group(panel, 'workshop-card-group');
      if (tab === 'features' || field === 'earrings') heading(container, caption);
      const row = group(container, field === 'hairStyle' ? 'workshop-cards workshop-cards-grid' : 'workshop-cards');
      row.setAttribute('role', 'group');
      row.setAttribute('data-card-field', field);
      label(row, caption);
      if (tab === 'wardrobe') outfitRows.set(field, container);
      CHARACTER_V2_OPTIONS[field].forEach((name, index) => {
        const card = button(row, null, () => apply(session.setOption(field, index)), 'character-' + field + '-' + index);
        if (field === 'hairStyle' || field === 'top') {
          const thumb = element('span', card);
          thumb.className = 'workshop-sample ' + (field === 'hairStyle' ? 'sample-hair' : 'sample-shirt');
          thumb.setAttribute('aria-hidden', 'true');
          thumb.style.setProperty('--variant', String(index));
          if (field === 'top') {
            const silhouette = topSilhouettes[index] ?? topSilhouettes[0];
            thumb.setAttribute('data-top-silhouette', silhouette.id);
            thumb.style.clipPath = silhouette.clipPath;
            thumb.style.background = silhouette.background;
          }
        }
        element('span', card, name);
        card.addEventListener('focus', () => {
          card.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
        });
        cardControls.push({field, index, card});
      });
    }
  }

  const colors = group(body, 'workshop-colors');
  const colorTitle = element('p', colors);
  const dots = group(colors, 'workshop-swatches');
  const paletteButtons = Array.from({length: 12}, (_, index) => button(dots, null, () => {
    finishEdit();
    const [field, values] = colorPalette(activeSlot);
    if (field) apply(session.setOption(field, index));
    else commitColor(index === 0 ? null : hex(values[index]));
  }));
  const colorRow = group(colors, 'workshop-color-fields');
  colorRow.id = 'character-custom-colors';
  colorRow.hidden = true;
  const customButton = button(dots, null, () => {
    colorRow.hidden = !colorRow.hidden;
    customButton.setAttribute('aria-expanded', String(!colorRow.hidden));
    if (!colorRow.hidden) colorRow.scrollIntoView({block: 'nearest'});
  }, 'character-custom-color');
  customButton.className = 'workshop-rainbow';
  customButton.setAttribute('aria-controls', colorRow.id);
  label(customButton, '自定义颜色');

  function colorPalette(slot) {
    return enumColors[slot] ?? [null, [null, ...PLAYER_APPEARANCE_OPTIONS.shirtColor.slice(0, 6)]];
  }

  function selectOutfit(slot) {
    finishEdit();
    outfitSlot = slot;
    for (const [key, control] of outfitParts) pressed(control, key === slot);
    for (const [field, row] of outfitRows) row.hidden = !wardrobe[slot][1].includes(field);
    selectColors(outfit, slot);
  }

  function selectColors(panel, slot) {
    activeSlot = slot;
    panel.append(colors);
    colorRow.hidden = true;
    customButton.setAttribute('aria-expanded', 'false');
    syncColors(session.identity);
  }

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
  bindContinuous(native, () => ({customColors: {[activeSlot]: native.value.toUpperCase()}}));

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

  function commitColor(value) {
    finishEdit();
    apply(session.updateEdit({customColors: {[activeSlot]: value}}));
  }

  function syncColors(identity, source) {
    const custom = identity.customColors?.[activeSlot];
    const current = custom ?? baseColor(identity, activeSlot);
    const locked = session.isLocked(activeSlot);
    colorTitle.textContent = t(slotNames[activeSlot]);
    colorTitle.className = locked ? 'is-locked' : '';
    colorTitle.style.position = 'static';
    colorTitle.style.width = 'auto';
    colorTitle.style.height = 'auto';
    colorTitle.style.overflow = 'visible';
    colorTitle.style.clipPath = 'none';
    colorTitle.setAttribute('data-visible-label', 'true');
    dots.setAttribute('aria-label', t(slotNames[activeSlot]));
    const [field, values] = colorPalette(activeSlot);
    if (activeSlot === 'skin') {
      const visibleCount = values.length + (customButton.hidden ? 0 : 1);
      dots.setAttribute('data-swatch-group', 'skin');
      dots.setAttribute('data-swatch-count', String(visibleCount));
      dots.style.setProperty('--swatch-count', String(visibleCount));
      dots.style.setProperty('--swatch-split-cols', String(Math.ceil(visibleCount / 2)));
    } else {
      if (typeof dots.removeAttribute === 'function') {
        dots.removeAttribute('data-swatch-group');
        dots.removeAttribute('data-swatch-count');
      } else {
        dots.setAttribute('data-swatch-group', '');
        dots.setAttribute('data-swatch-count', '');
      }
      if (typeof dots.style?.removeProperty === 'function') {
        dots.style.removeProperty('--swatch-count');
        dots.style.removeProperty('--swatch-split-cols');
      } else {
        dots.style.setProperty('--swatch-count', '');
        dots.style.setProperty('--swatch-split-cols', '');
      }
    }
    paletteButtons.forEach((node, index) => {
      node.hidden = index >= values.length;
      if (node.hidden) return;
      node.disabled = locked;
      const value = values[index];
      paintSwatch(node, value === null ? baseColor(identity, activeSlot) : hex(value),
        field ? t(CHARACTER_V2_OPTIONS[field][index]) : value === null ? t('使用原色') : hex(value));
      pressed(node, !custom && (field ? identity[field] === index : index === 0) ||
        Boolean(custom && !field && value !== null && custom === hex(value)));
    });
    pressed(customButton, Boolean(custom));
    if (source !== native) native.value = current;
    if (document.activeElement !== hexField || source === native) hexField.value = current;
    rgbBytes(current).forEach((value, index) => { channels[index].value = String(value); });
    for (const input of [native, hexField, ...channels, customButton]) input.disabled = locked;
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
  const pixelCanvas = label(element('canvas', board), '涂鸦画板。方向键移动，空格绘制。');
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

  label(canvas, '人物外观预览');
  label($('character-cancel'), '返回');
  localized.push([status, '预览暂不可用，仍可选择外观。'], [$('character-title'), '方块世界'],
    [next, '下一步 · 办市民名片'], [adjust, '← 返回微调'],
    [$('character-confirm'), '确认落户 · 进入长沙'], [$('character-resident-title'), '市民名片']);

  const place = $('character-resident-place');
  place.textContent = '';
  const placeLabel = element('label', place);
  const placeSelect = element('select', place);
  placeLabel.htmlFor = placeSelect.id = 'character-spawn-preset';
  let choices = [], cityLabel, includeSpawn;
  function setupPlaces(list, initial, city) {
    includeSpawn = list !== undefined;
    choices = resolveSpawnPresets({spawnPresets: list});
    cityLabel = city;
    placeSelect.textContent = '';
    for (const id of ['random', ...choices.map(preset => preset.id)]) {
      element('option', placeSelect).value = id;
    }
    placeSelect.value = initial === 'random' ? initial : pickSpawnPreset(choices, initial).id;
  }

  function localizePlaces() {
    const lang = getLocale();
    const english = lang.startsWith('en');
    placeLabel.textContent = [cityLabel, english ? 'Starting location' : '落户地点'].filter(Boolean).join(' · ');
    for (const option of placeSelect.children) {
      option.textContent = option.value === 'random' ? (english ? 'Random district' : '随机片区') :
        formatSpawnLabel(pickSpawnPreset(choices, option.value), lang);
    }
  }

  function showAngle(angle) {
    session.setAngle(angle);
    updatePreview(() => preview?.setAngle?.(session.preview.angle));
  }

  function setView(view, angle) {
    session.setView(view);
    updatePreview(() => preview?.setView(view));
    showAngle(angle);
  }

  function setAction(value) {
    session.setAction(value);
    updatePreview(() => preview?.setAction?.(value));
    syncAction();
  }

  function syncAction() {
    const actionLabel = t(actionNames[session.preview.action]);
    const caption = t('切换动作') + ' · ' + actionLabel;
    actionButton.setAttribute('aria-label', caption);
    actionButton.title = caption;
    const textSpan = actionButton.children?.[1];
    if (textSpan) textSpan.textContent = actionLabel;
  }

  function cycleAction() {
    if (!session || nameView) return;
    const index = actionOrder.indexOf(session.preview.action);
    const value = actionOrder[(index + 1) % actionOrder.length];
    if (session.preview.view !== 'full') setView('full', session.preview.angle);
    if (returnView) returnView = {...returnView, action: value};
    setAction(value);
  }

  canvas.addEventListener('pointerdown', event => {
    if (!preview || nameView || drag || event.isPrimary === false || event.button !== 0) return;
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
      setAction('idle');
      setView(focusView, 0);
    } else if (returnView) {
      const {view, angle, action} = returnView;
      returnView = undefined;
      setView(view, angle);
      setAction(action);
    }
    activeTab = key;
    for (const [id, {tab, panel}] of panelMap) {
      const selected = id === key;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
    if (key === 'wardrobe') selectOutfit(outfitSlot);
    else if (tabSlot[key]) selectColors(panelMap.get(key).panel, tabSlot[key]);
    options.scrollTop = 0;
  }

  function bindContinuous(input, patch) {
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
        editing = {input};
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
    editing = undefined;
    const result = session.endEdit({cancel});
    apply(result, {visual: false});
    if (cancel) updatePreview(() => preview?.setAppearance(session.identity));
  }

  function travelHistory(direction) {
    finishEdit();
    pixel.cancel();
    const prior = session.identity;
    if (!session[direction]()) return;
    const next = session.identity;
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
      if (redo) redo.disabled = !session.canRedo;
    }
  }

  function syncControls(identity, source) {
    for (const {axis, input, value} of morphControls) {
      const number = identity.bodyMorph?.[axis] ?? BODY_MORPH_DEFAULTS[axis];
      if (source !== input) input.value = String(number);
      input.style.setProperty('--fill', (number - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100 + '%');
      value.textContent = axis === 'height' ? number + ' cm' : (number > 0 ? '+' : '') + number;
    }
    for (const {field, index, card} of cardControls) {
      pressed(card, identity[field] === index);
      card.disabled = session.isLocked(field);
    }
    for (const notice of lockedNotices) notice.hidden = !session.isLocked('faceShape');
    nickname.disabled = nameDice.disabled = session.isLocked('nickname');
    syncColors(identity, source);
    syncHistory();
  }

  function newSave() { return typeof isNewSave === 'function' ? isNewSave() : isNewSave; }

  function locale() {
    localizePlaces();
    for (const [node, caption] of localized) node.textContent = t(caption);
    for (const [node, caption, attribute] of ariaLabels) node.setAttribute(attribute, t(caption));
    zoom.textContent = t(boardScroll.classList.contains('is-zoomed') ? '缩小' : '放大');
    syncNickname();
    if (session) {
      syncColors(session.identity);
      syncAction();
      $('character-resident-date').textContent = new Intl.DateTimeFormat(getLocale(), {
        year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Shanghai',
      }).format(landingDate);
    }
  }

  function releasePreview({defer = false} = {}) {
    observer?.disconnect();
    observer = null;
    const activePreview = preview;
    preview = null;
    if (!activePreview) return;
    activePreview.stop?.();
    if (defer) activePreview.dispose({deferred: true});
    else activePreview.dispose();
  }

  function previewUnavailable() {
    stopRotation();
    releasePreview();
    canvas.hidden = true;
    status.hidden = false;
    actionButton.disabled = true;
    if (document.activeElement === actionButton) panelMap.get(activeTab)?.tab.focus();
  }

  function updatePreview(update) {
    try { update(); } catch { previewUnavailable(); }
  }

  function open({enter = false, onCreated, spawnPresets: list = spawnPresets,
    initialSpawnId: initial = initialSpawnId, cityName: city = cityName} = {}) {
    if (session || creationConfirmed || !newSave() || welcome.hidden) return;
    setupPlaces(list, initial, city);
    enterOnConfirm = enter;
    afterConfirm = onCreated;
    landingDate = new Date();
    const initialPreview = {view: 'full', angle: 32, action: 'idle'};
    session = createCharacterCreationSession({initial: getAppearance(), isNewSave: true, ...initialPreview});
    worldWasInert = world.inert;
    world.inert = true;
    settingsWasInert = settings.inert;
    settings.inert = true;
    welcome.inert = true;
    actions.hidden = true;
    editor.hidden = false;
    resident.hidden = false;
    resident.inert = true;
    editor.setAttribute('data-step', 'shape');
    status.hidden = true;
    canvas.hidden = false;
    actionButton.disabled = false;
    outfitSlot = 'shirt';
    boardScroll.classList.remove('is-zoomed', 'is-panning');
    pan.hidden = true;
    pressed(pan, false);
    pressed(zoom, false);
    setPixelColor(pixelColor);
    selectTool('pen');
    selectTab('body');
    nicknameTouched = false;
    nickname.value = session.identity.nickname;
    loadPixels(session.identity);
    syncControls(session.identity);
    if (quickEnter) quickEnter.hidden = !(newSave() && enterOnConfirm);
    locale();
    updatePreview(() => {
      preview = previewFactory({canvas, appearance: session.identity, ...initialPreview});
      observer = observeSize(() => updatePreview(() => preview?.resize()));
      observer.observe(canvas);
    });
    panelMap.get('body').tab.focus();
  }

  function close({restoreFocus = true, deferPreviewDispose = false} = {}) {
    if (!session) return;
    pixel.cancel();
    stopRotation();
    session = editing = activeTab = returnView = nameView = afterConfirm = undefined;
    releasePreview({defer: deferPreviewDispose});
    editor.hidden = true;
    resident.hidden = true;
    drawer.inert = false;
    actions.hidden = false;
    world.inert = worldWasInert;
    settings.inert = settingsWasInert;
    welcome.inert = false;
    if (restoreFocus) $('start-button').focus();
  }

  function showName() {
    if (!session || nameView) return;
    pixel.cancel();
    finishEdit();
    stopRotation();
    nameView = session.preview;
    drawer.inert = true;
    resident.inert = false;
    editor.setAttribute('data-step', 'name');
    setView('full', 0);
    setAction('wave');
    const title = $('character-resident-title');
    title.tabIndex = -1;
    title.scrollIntoView?.({block: 'start', behavior: 'auto'});
    if (typeof nickname.focus === 'function') {
      nickname.focus({preventScroll: false});
    } else {
      title.focus({preventScroll: true});
    }
  }

  function backToShape() {
    const {view, angle, action} = nameView;
    nameView = undefined;
    drawer.inert = false;
    resident.inert = true;
    editor.setAttribute('data-step', 'shape');
    setAction(action);
    setView(view, angle);
    next.focus({preventScroll: true});
  }

  function commitAndClose(spawnId) {
    if (!session || creationConfirmed) return;
    const identity = session.identity;
    const resume = afterConfirm;
    creationConfirmed = true;
    close({deferPreviewDispose: true});
    onConfirm(identity, includeSpawn ? {enter: enterOnConfirm, spawnId} : {enter: enterOnConfirm});
    resume?.();
  }

  function complete() {
    if (!session || !nameView) return;
    pixel.cancel();
    finishEdit();
    nicknameTouched = true;
    if (!syncNickname(true) || !session.setNickname(nickname.value).ok) {
      nickname.focus();
      return;
    }
    const spawnId = pickSpawnPreset(choices, placeSelect.value).id;
    commitAndClose(spawnId);
  }

  const creatorActions = next?.parentElement ?? null;
  const quickEnter = creatorActions ? button(creatorActions, '默认直接进城', () => {
    if (!session || !newSave() || !enterOnConfirm) return;
    pixel.cancel();
    finishEdit();
    if (!String(session.identity?.nickname || '').trim()) {
      session.setNickname('长沙市民');
    }
    const spawnId = pickSpawnPreset(choices, placeSelect.value || 'wuyi').id || 'wuyi';
    commitAndClose(spawnId);
  }, 'character-quick-enter') : null;
  if (quickEnter) {
    quickEnter.className = 'workshop-secondary';
    quickEnter.hidden = true;
    if (creatorActions.insertBefore) creatorActions.insertBefore(quickEnter, next);
  }

  $('character-cancel').onclick = () => close();
  next.onclick = showName;
  adjust.onclick = backToShape;
  resident.onsubmit = event => {
    event.preventDefault();
    complete();
  };
  const cancelGestures = () => {
    pixel.cancel();
    stopRotation();
    finishEdit(true);
  };
  document.defaultView?.addEventListener('blur', cancelGestures);
  canvas.addEventListener('webglcontextlost', () => { if (session) previewUnavailable(); });
  editor.addEventListener('keydown', event => {
    if (!session || event.key === 'Escape') return;
    if (event.key === 'Tab') {
      const focusable = [...editor.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]')]
        .filter(node => node.tabIndex >= 0 && node.getClientRects().length && !node.closest('[inert]') &&
          document.defaultView.getComputedStyle(node).visibility === 'visible');
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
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
    if (nameView) backToShape();
    else close();
  }, true);
  editor.addEventListener('keyup', event => { if (session) event.stopPropagation(); });
  locale();
  return {locale, open, close};
}
