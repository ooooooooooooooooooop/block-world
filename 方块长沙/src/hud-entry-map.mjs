// Wave 7A · WP-B5: Single-primary HUD entry map & photo/postcard entry demotion.
// Read-only contract against index.html; never removes DOM nodes so existing listeners & shortcuts stay intact.

export const HUD_ENTRY_MAP = Object.freeze({
  wallet: Object.freeze({
    primary: '#hud-balance',
    secondary: Object.freeze(['phone:wallet']),
    remove: Object.freeze(['#wallet-button']),
    rationale: '顶部余额徽章为常驻唯一主入口，手机「零钱账本」保留为次级入口；隐藏快捷栏重复的钱包按钮（原按钮同样打开商店面板）。',
  }),
  map: Object.freeze({
    primary: '#minimap-button',
    secondary: Object.freeze(['phone:map']),
    remove: Object.freeze(['#map-button']),
    rationale: '右上角小地图为城市地图唯一主入口，手机地图与快捷键 M 保留为次级入口；隐藏快捷栏重复的地图按钮。',
  }),
  bag: Object.freeze({
    primary: '#inventory-button',
    secondary: Object.freeze(['phone:bag']),
    remove: Object.freeze([]),
    rationale: '随身背包在街头使用频次高，保留快捷栏作为唯一主入口，手机内背包降级为次级入口。',
  }),
  settings: Object.freeze({
    primary: '#settings-button',
    secondary: Object.freeze(['phone:settings']),
    remove: Object.freeze([]),
    rationale: '生活设置保留快捷栏主入口以保障桌面端与无障碍直达，手机内设置降级为次级入口。',
  }),
  friends: Object.freeze({
    primary: '#friends-button',
    secondary: Object.freeze(['phone:friends']),
    remove: Object.freeze([]),
    rationale: '好友同屏保留快捷栏主入口与联机状态反馈，手机内好友入口降级为次级入口。',
  }),
  album: Object.freeze({
    primary: '#album-button',
    secondary: Object.freeze(['phone:album']),
    remove: Object.freeze([]),
    rationale: '相册已收纳于更多工具菜单，作为唯一主入口，手机内相册降级为次级入口。',
  }),
});

export const DEMOTE_PHOTO_ENTRIES = Object.freeze([
  '#npc-photo',
  '#save-route-postcard',
  '#export-preview-postcard',
  '#export-album-postcard',
  '#album-export-batch',
  '#camera-button',
  '#touch-photo',
]);

export function resolveEntryElement(doc, ref) {
  if (!doc || typeof ref !== 'string' || !ref) return null;
  if (ref.startsWith('#')) {
    const id = ref.slice(1);
    return (typeof doc.getElementById === 'function' ? doc.getElementById(id) : null)
      ?? (typeof doc.querySelector === 'function' ? doc.querySelector(ref) : null);
  }
  if (ref.startsWith('phone:')) {
    const appId = ref.slice('phone:'.length);
    return typeof doc.querySelector === 'function'
      ? doc.querySelector(`[data-phone-app="${appId}"]`)
      : null;
  }
  return typeof doc.querySelector === 'function' ? doc.querySelector(ref) : null;
}

export function demotePhotoEntries(doc, entries = DEMOTE_PHOTO_ENTRIES) {
  const demoted = [];
  if (!doc || !Array.isArray(entries)) return demoted;
  for (const ref of entries) {
    const el = resolveEntryElement(doc, ref);
    if (!el) continue;
    el.setAttribute('data-v7-demoted', 'secondary');
    demoted.push(ref);
  }
  return demoted;
}

export function applyHudEntryMap(doc, map = HUD_ENTRY_MAP, options = {}) {
  const hidden = [];
  const kept = [];
  const demoted = [];
  if (!doc || !map || typeof map !== 'object') return { hidden, kept, demoted };

  const seenHidden = new Set();
  const seenKept = new Set();

  for (const entry of Object.values(map)) {
    if (!entry || typeof entry !== 'object') continue;

    if (typeof entry.primary === 'string' && entry.primary) {
      const primaryEl = resolveEntryElement(doc, entry.primary);
      if (primaryEl) {
        primaryEl.setAttribute('data-v7-entry-role', 'primary');
        if (!seenKept.has(entry.primary)) {
          seenKept.add(entry.primary);
          kept.push(entry.primary);
        }
      }
    }

    if (Array.isArray(entry.secondary)) {
      for (const ref of entry.secondary) {
        const el = resolveEntryElement(doc, ref);
        if (!el) continue;
        el.setAttribute('data-v7-demoted', 'secondary');
        if (!seenKept.has(ref)) {
          seenKept.add(ref);
          kept.push(ref);
        }
      }
    }

    if (Array.isArray(entry.remove)) {
      for (const ref of entry.remove) {
        const el = resolveEntryElement(doc, ref);
        if (!el) continue;
        el.hidden = true;
        el.setAttribute('aria-hidden', 'true');
        el.setAttribute('data-v7-demoted', 'hidden');
        if (!seenHidden.has(ref)) {
          seenHidden.add(ref);
          hidden.push(ref);
        }
      }
    }
  }

  const photoEntries = options.photoEntries === undefined ? DEMOTE_PHOTO_ENTRIES : options.photoEntries;
  if (Array.isArray(photoEntries) && photoEntries.length) {
    demoted.push(...demotePhotoEntries(doc, photoEntries));
  }

  return { hidden, kept, demoted };
}
