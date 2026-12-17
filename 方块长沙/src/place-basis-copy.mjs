// Wave 7A · WP-B5: Player-readable place basis copy & collapsible honesty disclosure.
// Preserves full honesty-contract disclosure and source links without exposing engineering jargon in primary summary.

export const FORBIDDEN_SUMMARY_TERMS = Object.freeze([
  '未经实测',
  '估算重建',
  '未核实',
  '地图来源点',
  '非实测站厅',
  '按地图道路边缘估算',
]);

function defaultLocalizedText(value) {
  if (typeof value === 'string') return value;
  return value?.zh ?? value?.en ?? '';
}

export function sanitizeSourceHref(source) {
  if (typeof source !== 'string') return '';
  const trimmed = source.trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|\.\/|\.\.\/|\/)/i.test(trimmed)) return trimmed;
  return '';
}

export function placeBasisCopy(input = {}, options = {}) {
  const {
    kind = 'scenic',
    wgs84 = false,
    estimated = false,
    source = '',
  } = input ?? {};
  const lt = typeof options?.localizedText === 'function' ? options.localizedText : defaultLocalizedText;
  const sourceHref = sanitizeSourceHref(source);
  const disclosureLabel = lt({ zh: 'ⓘ 位置说明', en: 'ⓘ Location note' });
  const sourceLabel = lt({ zh: '资料来源', en: 'Data source' });

  if (kind === 'metro-exit' || kind === 'metro') {
    if (wgs84) {
      return {
        summary: lt({ zh: '出口位置', en: 'Station Exit' }),
        detail: lt({
          zh: '按公开地图标注点放置，尚未现场测量。',
          en: 'Placed from public map coordinates; not yet field-surveyed.',
        }),
        sourceHref,
        disclosureLabel,
        sourceLabel,
      };
    }
    return {
      summary: lt({ zh: '出口大致位置', en: 'Approximate Exit' }),
      detail: lt({
        zh: '根据现场照片与周边街景推算，尚未现场测量，可能有数米偏差。',
        en: 'Estimated from site photos and nearby street views; not field-surveyed and may vary by a few meters.',
      }),
      sourceHref,
      disclosureLabel,
      sourceLabel,
    };
  }

  if (kind === 'foyer') {
    if (estimated) {
      return {
        summary: lt({ zh: '五一广场地下通道', en: 'Wuyi Square Underpass' }),
        detail: lt({
          zh: '根据公开资料与现场照片推算搭建，尚未按实测站厅还原，乘车区域与站台暂未开放。',
          en: 'Built from public references and site photos rather than a field survey; boarding concourse and platforms are not yet open.',
        }),
        sourceHref,
        disclosureLabel,
        sourceLabel,
      };
    }
    return {
      summary: lt({ zh: '五一广场地下通道', en: 'Wuyi Square Underpass' }),
      detail: lt({
        zh: '公共步行连接区域，乘车区域与站台暂未开放。',
        en: 'Public pedestrian connection; boarding concourse and platforms are not yet open.',
      }),
      sourceHref,
      disclosureLabel,
      sourceLabel,
    };
  }

  if (estimated) {
    return {
      summary: lt({ zh: '街区导览牌', en: 'Area Signpost' }),
      detail: lt({
        zh: '设施位置参考地图道路边缘推算，路牌指向尚未逐一现场核对。',
        en: 'Placement is inferred along mapped road edges and signpost directions are not yet field-verified.',
      }),
      sourceHref,
      disclosureLabel,
      sourceLabel,
    };
  }

  return {
    summary: lt({ zh: '街区导览牌', en: 'Area Signpost' }),
    detail: lt({
      zh: '现场路牌指向尚未逐一核对，请结合地图参考周边方向。',
      en: 'Signpost directions have not yet been field-verified; use the map for exact orientation.',
    }),
    sourceHref,
    disclosureLabel,
    sourceLabel,
  };
}

export function renderBasisDisclosure(doc, copy, options = {}) {
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('renderBasisDisclosure requires a Document-like object');
  }
  const lt = typeof options?.localizedText === 'function' ? options.localizedText : defaultLocalizedText;
  const safeCopy = copy && typeof copy === 'object' ? copy : {};

  const details = doc.createElement('details');
  details.className = 'v7-basis';

  const summaryEl = doc.createElement('summary');
  summaryEl.className = 'v7-basis-trigger';
  summaryEl.textContent = safeCopy.disclosureLabel || lt({ zh: 'ⓘ 位置说明', en: 'ⓘ Location note' });
  details.appendChild(summaryEl);

  const body = doc.createElement('div');
  body.className = 'v7-basis-body';

  if (safeCopy.summary) {
    const headline = doc.createElement('p');
    headline.className = 'v7-basis-summary';
    headline.textContent = String(safeCopy.summary);
    body.appendChild(headline);
  }

  if (safeCopy.detail) {
    const detailEl = doc.createElement('p');
    detailEl.className = 'v7-basis-detail';
    detailEl.textContent = String(safeCopy.detail);
    body.appendChild(detailEl);
  }

  const href = sanitizeSourceHref(safeCopy.sourceHref);
  if (href) {
    const sourceRow = doc.createElement('p');
    sourceRow.className = 'v7-basis-source';
    const link = doc.createElement('a');
    link.className = 'v7-basis-link';
    link.setAttribute('href', href);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noreferrer');
    link.textContent = safeCopy.sourceLabel || lt({ zh: '资料来源', en: 'Data source' });
    sourceRow.appendChild(link);
    body.appendChild(sourceRow);
  }

  details.appendChild(body);
  return details;
}
