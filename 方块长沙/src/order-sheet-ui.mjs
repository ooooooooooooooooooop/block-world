const defaultEscape = text => String(text ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[ch]));

const defaultTranslate = value => value;
const defaultFormatCoins = amount => `${amount} 长沙币`;

const CUP_SIZES = Object.freeze(['medium', 'large', 'bucket']);

/**
 * Render a fieldset of radio or checkbox choice chips for food/drink ordering.
 * Preserves `data-food-field` and `value` semantics for `handleFoodChange`.
 */
export function renderChoiceChips({
  field,
  legend,
  options = [],
  selected,
  multi = false,
  limit = Infinity,
  pricePrefix = '',
  t,
  escape,
  formatCoins,
} = {}) {
  if (!Array.isArray(options) || options.length === 0) return '';
  const tr = typeof t === 'function' ? t : defaultTranslate;
  const esc = typeof escape === 'function' ? escape : defaultEscape;
  const fmt = typeof formatCoins === 'function' ? formatCoins : defaultFormatCoins;
  const prefix = typeof pricePrefix === 'string' ? pricePrefix : '';

  const picked = multi
    ? (Array.isArray(selected) ? selected : selected instanceof Set ? [...selected] : [])
    : [];
  const cap = Number.isFinite(limit) ? limit : Infinity;
  const inputType = multi ? 'checkbox' : 'radio';
  const safeField = esc(field ?? '');
  const inputName = `food-${safeField}`;

  const chipsHtml = options.map(option => {
    const id = option?.id ?? '';
    const isSelected = multi ? picked.includes(id) : selected === id;
    const isDisabled = multi && !isSelected && picked.length >= cap;
    const hasPrice = Number.isFinite(option?.price) && option.price > 0;
    const noteText = typeof option?.note === 'string' && option.note ? tr(option.note) : '';
    const classes = [
      'v7-chip',
      isSelected ? 'is-selected' : '',
      isDisabled ? 'is-disabled' : '',
    ].filter(Boolean).join(' ');

    return `<label class="${classes}">`
      + `<input class="v7-chip-input" type="${inputType}" name="${inputName}" data-food-field="${safeField}" value="${esc(id)}"${isSelected ? ' checked' : ''}${isDisabled ? ' disabled' : ''}>`
      + `<span class="v7-chip-label">${esc(tr(option?.name ?? ''))}</span>`
      + (hasPrice ? `<span class="v7-chip-price">${esc(`${prefix}${fmt(option.price)}`)}</span>` : '')
      + (noteText ? `<span class="v7-chip-note">${esc(noteText)}</span>` : '')
      + `</label>`;
  }).join('');

  return `<fieldset class="v7-chip-group" data-food-group="${safeField}">`
    + `<legend class="v7-chip-legend">${esc(tr(legend ?? ''))}</legend>`
    + `<div class="v7-chip-grid">${chipsHtml}</div>`
    + `</fieldset>`;
}

/**
 * Render a receipt-style live summary row with dashed dividers and tabular numerals.
 */
export function renderOrderReceipt({
  label,
  amount,
  t,
  escape,
  formatCoins,
} = {}) {
  const tr = typeof t === 'function' ? t : defaultTranslate;
  const esc = typeof escape === 'function' ? escape : defaultEscape;
  const fmt = typeof formatCoins === 'function' ? formatCoins : defaultFormatCoins;
  const hasAmount = Number.isFinite(amount);
  const labelText = label == null ? '' : String(label);

  return `<div class="v7-order-receipt" aria-live="polite">`
    + `<span class="v7-receipt-label">${esc(tr(labelText))}</span>`
    + `<span class="v7-receipt-divider" aria-hidden="true"></span>`
    + (hasAmount ? `<strong class="v7-receipt-amount">${esc(fmt(amount))}</strong>` : '')
    + `</div>`;
}

/**
 * Render an order card shell with optional CSS-only cup-size meter.
 */
export function renderOrderCardShell({
  title,
  subtitle,
  bodyHtml,
  actionsHtml,
  cupSize,
  t,
  escape,
} = {}) {
  const tr = typeof t === 'function' ? t : defaultTranslate;
  const esc = typeof escape === 'function' ? escape : defaultEscape;
  const activeCup = CUP_SIZES.includes(cupSize) ? cupSize : null;
  const cupMeterHtml = activeCup
    ? `<div class="v7-cup-meter" data-cup-size="${esc(activeCup)}" aria-hidden="true">`
      + `<span class="v7-cup-silhouette v7-cup-medium"></span>`
      + `<span class="v7-cup-silhouette v7-cup-large"></span>`
      + `<span class="v7-cup-silhouette v7-cup-bucket"></span>`
      + `</div>`
    : '';
  const subtitleHtml = subtitle
    ? `<p class="v7-order-card-subtitle">${esc(tr(subtitle))}</p>`
    : '';
  const actionsBlock = actionsHtml
    ? `<div class="economy-actions v7-order-card-actions">${actionsHtml}</div>`
    : '';

  return `<article class="economy-card v7-order-card">`
    + `<header class="v7-order-card-head">`
    + `<div class="v7-order-card-titles">`
    + `<h3 class="v7-order-card-title">${esc(tr(title ?? ''))}</h3>`
    + subtitleHtml
    + `</div>`
    + cupMeterHtml
    + `</header>`
    + `<div class="v7-order-card-body">${bodyHtml ?? ''}</div>`
    + actionsBlock
    + `</article>`;
}
