// Tracking IDs are separate from the map's free-text search aliases.
// Pass resolveTrackedId(goalId) to filterMinimapPois before spacing/culling.
export function mergeMiniPois(base, street) {
  const rows = [...(Array.isArray(base) ? base : []), ...(Array.isArray(street) ? street : [])]
    .filter(p => p?.id && Number.isFinite(p.world?.x) && Number.isFinite(p.world?.z));
  const parents = new Map();
  function root(id) {
    while (parents.has(id)) id = parents.get(id);
    return id;
  }
  // A later record can join two earlier IDs. Resolve all links before emitting.
  for (const p of rows) {
    for (const anchor of [p.streetAnchorId, p.anchorId]) {
      if (!anchor) continue;
      const a = root(anchor), b = root(p.id);
      if (a !== b) parents.set(b, a);
    }
  }
  const groups = new Map(), aliases = new Map();
  for (const p of rows) {
    const key = root(p.id);
    if (!groups.has(key)) groups.set(key, { ...p });
    const poi = groups.get(key);
    for (const id of [p.id, p.streetAnchorId, p.anchorId]) {
      if (id && id !== poi.id) aliases.set(id, poi.id);
    }
    // Keep the original discovery key, position and metadata. Enrich only the icon.
    if (p.kind) poi.kind = p.kind;
    if (p.interactionKind) poi.interactionKind = p.interactionKind;
    if (p.serviceCapabilities) poi.serviceCapabilities = p.serviceCapabilities;
    if (p.mapCategory) poi.mapCategory = p.mapCategory;
    if (p.category) poi.category ??= p.category;
  }
  return { pois: [...groups.values()], aliases, resolveTrackedId: id => aliases.get(id) ?? id };
}

function iconKind(poi) {
  const { kind, interactionKind } = poi;
  const services = Array.isArray(poi.serviceCapabilities) ? poi.serviceCapabilities : [];
  if (kind === 'river-fishing' || kind === 'fishing-spot' || interactionKind === 'river-fishing'
      || services.includes('fishing')) return 'hook';
  if (kind === 'tea' || services.includes('tea')) return 'tea';
  if (['tofu', 'noodles', 'snack'].includes(kind)
      || services.includes('snack') || services.includes('noodles')) return 'snack';
  if (kind === 'bike-dock' || kind === 'scooter-dock') return kind;
  return poi.category || poi.mapCategory || services.length
    || ['neon', 'river', 'fish-market', 'tackle-shop'].includes(kind) ? 'generic' : 'dot';
}

// Coordinates are logical pixels in the existing minimap DPR transform.
export function paintMiniIcon(ctx, { poi, x, y }, discovered) {
  const kind = iconKind(poi);
  ctx.save();
  try {
    ctx.translate(x, y);
    ctx.strokeStyle = '#253936';
    ctx.fillStyle = discovered ? '#f3cb68' : '#f5edda';
    ctx.lineWidth = 1;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    if (kind === 'dot') ctx.rect(-2.5, -2.5, 5, 5);
    else ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (kind === 'dot') return;

    ctx.beginPath();
    ctx.lineWidth = 1.2;
    switch (kind) {
      case 'tea':
        ctx.moveTo(-2.7, -1.5); ctx.lineTo(2.7, -1.5);
        ctx.moveTo(-2, -1.5); ctx.lineTo(-1.5, 3); ctx.lineTo(1.5, 3); ctx.lineTo(2, -1.5);
        ctx.moveTo(0, -1.5); ctx.lineTo(0.8, -3.4); ctx.lineTo(2, -3.4);
        break;
      case 'snack':
        ctx.moveTo(-3, 3); ctx.lineTo(3, -3);
        ctx.fillStyle = ctx.strokeStyle;
        for (const t of [-1.35, 1.1]) {
          ctx.moveTo(t + 1.4, -t); ctx.arc(t, -t, 1.4, 0, Math.PI * 2);
        }
        ctx.fill();
        break;
      case 'bike-dock':
        for (const cx of [-2.4, 2.4]) {
          ctx.moveTo(cx + 1.55, 1.3); ctx.arc(cx, 1.3, 1.55, 0, Math.PI * 2);
        }
        ctx.moveTo(-2.4, 1.3); ctx.lineTo(-1, -1.3); ctx.lineTo(1.5, -1.3);
        ctx.lineTo(2.4, 1.3); ctx.moveTo(1.5, -1.3); ctx.lineTo(1, -2.7); ctx.lineTo(2.4, -2.7);
        break;
      case 'scooter-dock':
        ctx.moveTo(-3, 2.5); ctx.lineTo(2, 2.5); ctx.lineTo(3, -2); ctx.lineTo(1.9, -2);
        ctx.moveTo(0, -3.5); ctx.lineTo(-2.3, -0.8); ctx.lineTo(0, -0.8); ctx.lineTo(-1.5, 1.1);
        break;
      case 'hook':
        ctx.arc(1.5, -2.7, 0.85, 0, Math.PI * 2);
        ctx.moveTo(1.5, -1.85); ctx.lineTo(1.5, 1);
        ctx.arc(-0.5, 1, 2, 0, Math.PI); ctx.lineTo(-2.5, -0.6); ctx.lineTo(-1.2, 0.5);
        break;
      default:
        ctx.moveTo(0, -3); ctx.lineTo(3, 0); ctx.lineTo(0, 3); ctx.lineTo(-3, 0); ctx.closePath();
    }
    ctx.stroke();
  } finally {
    ctx.restore();
  }
}
