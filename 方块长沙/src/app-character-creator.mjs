import {decodePlayerAppearance,normalizePlayerAppearance,PLAYER_APPEARANCE_OPTIONS} from './player-appearance.mjs';
import {createPlayerPreview} from './player-preview.mjs';
import {t} from './i18n.mjs';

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
  previewFactory = createPlayerPreview, observeSize = callback => new ResizeObserver(callback)}) {
  const $ = id => document.getElementById(id);
  const welcome = $('welcome'), actions = $('welcome-actions'), editor = $('character-editor');
  const trigger = $('character-edit'), canvas = $('character-canvas'), world = $('world');
  const status = $('character-preview-status'), face = $('character-face'), full = $('character-full');
  const controls = Object.entries(PLAYER_APPEARANCE_OPTIONS).map(([field, options]) => {
    const label = document.createElement('label'), caption = document.createElement('span');
    const select = document.createElement('select');
    select.id = `character-${field}`;
    const choices = options.map((_, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      select.append(option);
      return option;
    });
    label.append(caption, select);
    $('character-options').append(label);
    select.onchange = () => {
      if (!draft) return;
      draft = {...draft, [field]: Number(select.value)};
      updatePreview(() => preview?.setAppearance(draft));
    };
    return {field, caption, select, choices};
  });
  let draft, preview, observer, worldWasInert;

  function locale() {
    for (const {field, caption, choices} of controls) {
      const [name, ...options] = labels[field];
      caption.textContent = t(name);
      choices.forEach((option, index) => { option.textContent = t(options[index]); });
    }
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
    face.disabled = full.disabled = true;
    if (document.activeElement === face || document.activeElement === full) controls[0].select.focus();
  }

  function updatePreview(update) {
    try { update(); } catch { previewUnavailable(); }
  }

  function showView(view) {
    face.setAttribute('aria-pressed', String(view === 'face'));
    full.setAttribute('aria-pressed', String(view === 'full'));
    updatePreview(() => preview?.setView(view));
  }

  function open() {
    if (draft || trigger.disabled || welcome.hidden) return;
    draft = normalizePlayerAppearance(getAppearance());
    for (const {field, select} of controls) select.value = String(draft[field]);
    worldWasInert = world.inert;
    world.inert = true;
    actions.hidden = true;
    editor.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    canvas.hidden = status.hidden = true;
    face.disabled = full.disabled = false;
    showView('face');
    updatePreview(() => {
      canvas.hidden = false;
      preview = previewFactory({canvas, appearance: draft, view: 'face'});
      observer = observeSize(() => updatePreview(() => preview?.resize()));
      observer.observe(canvas);
    });
    (face.disabled ? controls[0].select : face).focus();
  }

  function close({restoreFocus = true} = {}) {
    if (!draft) return;
    draft = null;
    releasePreview();
    editor.hidden = true;
    actions.hidden = false;
    trigger.setAttribute('aria-expanded', 'false');
    world.inert = worldWasInert;
    if (restoreFocus) trigger.focus();
  }

  trigger.onclick = open;
  face.onclick = () => showView('face');
  full.onclick = () => showView('full');
  $('character-cancel').onclick = () => close();
  $('character-confirm').onclick = () => {
    if (!draft) return;
    onConfirm(draft);
    close();
  };
  canvas.addEventListener('webglcontextlost', () => { if (draft) previewUnavailable(); });
  welcome.addEventListener('keydown', event => {
    if (draft && event.key !== 'Escape') event.stopPropagation();
  });
  document.addEventListener('keydown', event => {
    if (!draft || event.key !== 'Escape' || event.defaultPrevented) return;
    event.stopPropagation();
    event.preventDefault();
    close();
  });
  welcome.addEventListener('keyup', event => { if (draft) event.stopPropagation(); });
  locale();
  return {locale, close};
}
