export const MAX_COMMERCE_INTERACTION_RADIUS = 4.2;

export function buildCommerceRouteTarget({ shop, spots, localizedName } = {}) {
  if (!shop || typeof shop !== 'object' || !Array.isArray(spots)) return null;
  const { id, name, anchorId = id, radiusMeters } = shop;
  if (typeof id !== 'string' || !id || typeof anchorId !== 'string' || !anchorId) return null;
  const spot = spots.find(item => item && item.id === anchorId);
  if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return null;
  const rawRadius = Number(radiusMeters ?? spot.interactionRadius ?? spot.radiusMeters ?? spot.radius);
  const interactionRadius = Number.isFinite(rawRadius) && rawRadius > 0
    ? Math.min(rawRadius, MAX_COMMERCE_INTERACTION_RADIUS)
    : MAX_COMMERCE_INTERACTION_RADIUS;
  return {
    id: `commerce:${id}`,
    name: localizedName ?? name,
    world: { x: spot.x, z: spot.z },
    interactionRadius,
  };
}
