import {decodePlayerAppearance,normalizePlayerAppearance,PLAYER_APPEARANCE_OPTIONS} from './player-appearance.mjs';
import {t} from './i18n.mjs';
import {
  CHARACTER_PREVIEW_ACTIONS, CHARACTER_STYLE_PRESETS, CHARACTER_V2_OPTIONS,
  createCharacterCreationSession, createCharacterIdentityPreview,
} from './character-creator-v2.mjs';

const labels = {
  eyeShape: ['眼型', '经典眼型', '宽眼', '高眼'],
  eyeSpacing: ['眼距', '标准眼距', '近眼距', '远眼距'],
  mouthShape: ['嘴型', '经典嘴型', '宽嘴', '张嘴'],
  skinTone: ['肤色', '浅棕', '浅杏', '暖棕', '暖杏', '深棕', '深褐'],
  hairStyle: ['发型', '短发', '马尾', '侧梳', '寸头', '发髻', '齐耳短发'],
  hairColor: ['发色', '炭棕', '栗棕', '暖栗', '墨黑', '灰褐', '金棕'],
  shirtColor: ['上衣色', '天蓝', '青绿', '陶棕', '浅紫', '苔绿', '玫红'],
};

export function readPlayerAppearance(value) {
  if (typeof value === 'string') return decodePlayerAppearance(value);
  if ((value?.version !== undefined && value.version !== 1) ||
      (value?.schemaVersion !== undefined && value.schemaVersion !== 1)) return normalizePlayerAppearance();
  return normalizePlayerAppearance(value);
}

export function bindCharacterCreator({document, getAppearance, onConfirm,
  isNewSave = () => true,
  previewFactory = createCharacterIdentityPreview, observeSize = callback => new ResizeObserver(callback)}) {
  const $ = id => document.getElementById(id);
  const welcome = $('welcome'), actions = $('welcome-actions'), editor = $('character-editor');
  const trigger = $('character-edit'), canvas = $('character-canvas'), world = $('world');
  const status = $('character-preview-status'), face = $('character-face'), full = $('character-full');
  const optionsPanel = $('character-options');
  const controls = [];
  const localized = [];
  let enterOnConfirm = false;
  let session, preview, observer, worldWasInert;

  function makeElement(tag, parent, text) {
    const element = document.createElement(tag);
    if (text) localized.push([element, text]);
    parent.append(element);
    return element;
  }

  function makeChoice(parent, name, items) {
    const label = makeElement('label', parent);
    makeElement('span', label, name);
    const select = makeElement('select', label);
    for (const [value, caption] of items) makeElement('option', select, caption).value = String(value);
    return select;
  }

  function apply(result, refreshPreview = true) {
    if (!result?.ok) return;
    syncControls();
    if (result.changed && refreshPreview) updatePreview(() => preview?.setAppearance(session.identity));
  }

  function appearanceChoice(parent, field, name, options, prefix) {
    const select = makeChoice(parent, name, options.map((caption, index) => [index, caption]));
    select.id = prefix + field;
    select.onchange = () => apply(session?.setOption(field, Number(select.value)));
    controls.push({field, select, size: options.length});
    return select;
  }

  function button(parent, text, onclick) {
    const element = makeElement('button', parent, text);
    element.type = 'button';
    element.className = 'secondary';
    element.onclick = onclick;
    return element;
  }

  for (const [field, [name, ...options]] of Object.entries(labels)) {
    appearanceChoice(optionsPanel, field, name, options, 'character-');
  }
  const preset = makeChoice(optionsPanel, '起手风格', [['', '选择风格'], ...CHARACTER_STYLE_PRESETS.map(({id, name}) => [id, name])]);
  preset.id = 'character-preset';
  preset.onchange = () => apply(session?.applyPreset(preset.value));

  const nicknameLabel = makeElement('label', optionsPanel);
  makeElement('span', nicknameLabel, '昵称（选填）');
  const nickname = makeElement('input', nicknameLabel);
  nickname.id = 'character-nickname';
  nickname.type = 'text';
  nickname.autocomplete = 'off';
  if (nickname.style) Object.assign(nickname.style, {
    width: '100%', minWidth: '0', minHeight: '40px', boxSizing: 'border-box',
    background: '#253a34', color: '#e2e9d2', border: '1px solid #819071',
    borderRadius: '2px', paddingInline: '7px', font: 'inherit',
  });
  nickname.setAttribute('aria-describedby', 'character-nickname-status');
  const feedback = makeElement('small', nicknameLabel);
  feedback.id = 'character-nickname-status';
  feedback.setAttribute('aria-live', 'polite');

  const detailNames = {
    faceShape: '脸型', irisColor: '瞳色', browShape: '眉形', blush: '腮红',
    freckles: '雀斑', mustache: '小胡子', top: '上装', bottoms: '下装', shoes: '鞋款',
    glasses: '眼镜', hat: '帽子', backpack: '背包', earrings: '耳饰',
  };
  const details = makeElement('details', optionsPanel);
  if (details.style) details.style.gridColumn = '1 / -1';
  makeElement('summary', details, '精细外观');
  const detailOptions = makeElement('div', details);
  detailOptions.className = 'character-options';
  const lockNotice = makeElement('small', details, '五官与肤色在角色创建后固定。');
  for (const [field, options] of Object.entries(CHARACTER_V2_OPTIONS)) {
    // Shirt dye has the same range in both editors.
    if (field !== 'shirtColor') {
      appearanceChoice(detailOptions, field, labels[field]?.[0] ?? detailNames[field], options, 'character-detail-');
    }
  }
  const resetChoice = makeChoice(details, '恢复项目', Object.keys(CHARACTER_V2_OPTIONS)
    .map(field => [field, labels[field]?.[0] ?? detailNames[field]]).concat([['nickname', '昵称']]));
  button(details, '恢复本项', () => apply(session?.resetOption(resetChoice.value), resetChoice.value !== 'nickname'));
  const undo = button(details, '撤销', () => {
    if (session?.undo()) apply({ok: true, changed: true});
  });
  const redo = button(details, '重做', () => {
    if (session?.redo()) apply({ok: true, changed: true});
  });
  const actionLabels = ['站立', '走路', '跑步', '骑行', '挥手'];
  const action = makeChoice(optionsPanel, '试演动作', CHARACTER_PREVIEW_ACTIONS.map((id, index) => [id, actionLabels[index]]));
  action.id = 'character-action';
  action.onchange = () => {
    if (session?.setAction(action.value)) {
      if (action.value !== 'idle' && session.preview.view !== 'full') showView('full');
      updatePreview(() => preview?.setAction?.(action.value));
    }
  };
  const angleLabel = makeElement('label', optionsPanel);
  makeElement('span', angleLabel, '旋转预览');
  const angle = makeElement('input', angleLabel);
  angle.id = 'character-angle';
  angle.type = 'range';
  angle.min = '0';
  angle.max = '359';
  angle.oninput = () => {
    if (session?.setAngle(Number(angle.value))) updatePreview(() => preview?.setAngle?.(session.preview.angle));
  };

  function clearNicknameFeedback() {
    feedback.textContent = '';
    nickname.setAttribute('aria-invalid', 'false');
  }

  function updateNickname() {
    if (!session || nickname.value === session.identity.nickname) {
      clearNicknameFeedback();
      return true;
    }
    const result = nickname.value === '' ? session.clearNickname() : session.setNickname(nickname.value);
    if (result.ok) {
      apply(result, false);
      return true;
    }
    feedback.textContent = t(result.code === 'NICKNAME_TOO_LONG'
      ? '昵称最多 12 个字。' : '请输入文字或数字，可用空格、间隔号、连字符或下划线分隔。');
    nickname.setAttribute('aria-invalid', 'true');
    return false;
  }

  nickname.onchange = updateNickname;
  nickname.addEventListener('input', clearNicknameFeedback);

  function syncControls() {
    const identity = session.identity;
    for (const {field, select, size} of controls) {
      select.value = identity[field] < size ? String(identity[field]) : '';
      select.disabled = session.isLocked(field);
    }
    preset.value = CHARACTER_STYLE_PRESETS.find(({appearance}) =>
      Object.entries(appearance).every(([field, value]) => identity[field] === value))?.id ?? '';
    nickname.value = identity.nickname;
    clearNicknameFeedback();
    undo.disabled = !session.canUndo;
    redo.disabled = !session.canRedo;
    lockNotice.hidden = !session.isLocked('faceShape');
  }

  function locale() {
    $('character-title').textContent = t((typeof isNewSave === 'function' ? isNewSave() : isNewSave) ? '创建角色' : '编辑角色');
    $('character-confirm').textContent = t(enterOnConfirm ? '以此造型进城' : '用这个造型');
    for (const [element, caption] of localized) element.textContent = t(caption);
  }

  function releasePreview() {
    observer?.disconnect();
    observer = null;
    preview?.dispose();
    preview = null;
  }

  function previewUnavailable() {
    releasePreview();
    canvas.hidden = true;
    status.hidden = false;
    face.disabled = full.disabled = action.disabled = angle.disabled = true;
    if ([face, full, action, angle].includes(document.activeElement)) preset.focus();
  }

  function updatePreview(update) {
    try { update(); } catch { previewUnavailable(); }
  }

  function showView(view) {
    if (!session?.setView(view)) return;
    face.setAttribute('aria-pressed', String(view === 'face'));
    full.setAttribute('aria-pressed', String(view === 'full'));
    updatePreview(() => preview?.setView(view));
  }

  function open({enter = false} = {}) {
    if (session || trigger.disabled || welcome.hidden) return;
    enterOnConfirm = enter;
    session = createCharacterCreationSession({
      initial: getAppearance(), isNewSave: typeof isNewSave === 'function' ? isNewSave() : isNewSave,
    });
    locale();
    syncControls();
    details.open = false;
    action.value = 'idle';
    angle.value = '0';
    worldWasInert = world.inert;
    world.inert = true;
    actions.hidden = true;
    editor.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    canvas.hidden = status.hidden = true;
    face.disabled = full.disabled = action.disabled = angle.disabled = false;
    showView('face');
    updatePreview(() => {
      canvas.hidden = false;
      preview = previewFactory({canvas, appearance: session.identity, view: 'face'});
      observer = observeSize(() => updatePreview(() => preview?.resize()));
      observer.observe(canvas);
    });
    (face.disabled ? preset : face).focus();
  }

  function close({restoreFocus = true} = {}) {
    if (!session) return;
    session = null;
    releasePreview();
    editor.hidden = true;
    actions.hidden = false;
    trigger.setAttribute('aria-expanded', 'false');
    world.inert = worldWasInert;
    if (restoreFocus) (enterOnConfirm ? $('start-button') : trigger).focus();
  }

  trigger.onclick = open;
  face.onclick = () => showView('face');
  full.onclick = () => showView('full');
  $('character-cancel').onclick = () => close();
  $('character-confirm').onclick = () => {
    if (!session || !updateNickname()) {
      if (session) nickname.focus();
      return;
    }
    const identity = session.identity;
    close();
    onConfirm(identity, {enter: enterOnConfirm});
  };
  canvas.addEventListener('webglcontextlost', () => { if (session) previewUnavailable(); });
  welcome.addEventListener('keydown', event => {
    if (session && event.key !== 'Escape') event.stopPropagation();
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
