"""Storey-specific floor/flight separation in the existing metre frame.

The source authorizes a public floor; this module determines which part can
coexist with a stepped flight at another height. Projected stair symbols are
not declarations of full-height shafts. Clearance values remain model estimates.
"""
import math
from shapely import make_valid, set_precision
from shapely.geometry import Polygon, LineString
from shapely.ops import unary_union

PRECISION = .001
TREAD_THICKNESS = .16


def compile_volume_stages(labels, terminal_level, *, terminal_kind,
                          finish_offset=.1, slab_thickness=.22, entry_height=None):
    """A room's last interval must declare its roof or open-air termination.

    A host ending at that same named level has no higher solid to supply an
    underside. Reserve its real slab explicitly; host holes and separately
    authored terminal openings are still consumed by the horizontal compiler.
    """
    if (not isinstance(labels, (list, tuple)) or not labels or
            any(not isinstance(label, str) or not label for label in labels) or
            len(set(labels)) != len(labels) or not isinstance(terminal_level, str) or
            not terminal_level or terminal_level in labels or terminal_kind not in {'closed', 'open'}):
        raise ValueError('Invalid named room termination')
    if (not all(math.isfinite(value) and value > 0 for value in [finish_offset, slab_thickness]) or
            entry_height is not None and (not math.isfinite(entry_height) or entry_height <= finish_offset)):
        raise ValueError('Invalid room/slab dimensions')
    stages = []
    for index, label in enumerate(labels):
        next_level = labels[index+1] if index+1 < len(labels) else terminal_level
        stages.append(dict(id=label+'Slab',
                           **{'from': dict(id=label, offset=-slab_thickness if index else 0),
                              'to': dict(id=label, offset=finish_offset)}))
        entry = entry_height if index == 0 else None
        if entry is not None:
            stages.append(dict(id=label+'Entry',
                               **{'from': dict(id=label, offset=finish_offset),
                                  'to': dict(id=label, offset=entry)}))
        cap = index+1 < len(labels) or terminal_kind == 'closed'
        stages.append(dict(id=label,
                           **{'from': dict(id=label, offset=entry if entry is not None else finish_offset),
                              'to': dict(id=next_level, offset=-slab_thickness if cap else 0)}))
    if terminal_kind == 'closed':
        stages.append(dict(id=terminal_level+'Slab',
                           **{'from': dict(id=terminal_level, offset=-slab_thickness),
                              'to': dict(id=terminal_level, offset=0)}))
    return stages


def compose_public_floor(ground, extensions, tenant_owned):
    """Authored approaches cannot override a lease after a geometry union.

    Stepped-flight clearance is assembled separately; a facility symbol
    does not become a lease or full-height solid through this operation.
    """
    return unary_union([ground, *extensions]).difference(tenant_owned)


def polygon_parts(g):
    if g.geom_type == 'Polygon':
        return [g] if g.area > 1e-7 else []
    return [p for child in getattr(g, 'geoms', []) for p in polygon_parts(child)]


def polygonal(g):
    parts = polygon_parts(set_precision(make_valid(g), PRECISION, mode='valid_output'))
    return unary_union(parts) if parts else Polygon()


def exact_polygonal(g):
    """Finished floor operands share their source edges with actual treads.

    Structural masks retain polygonal()'s grid. Snapping just a recovered
    patch can leave a sub-mm slit inside an otherwise continuous floor.
    """
    parts = polygon_parts(make_valid(g))
    return unary_union(parts) if parts else Polygon()


def stepped_profile(stair, elevations, finish_offset=.1):
    a, b = stair['from'], stair['to']
    length = math.dist([a['x'], a['z']], [b['x'], b['z']])
    low = elevations[a['level']] + finish_offset
    high = elevations[b['level']] + finish_offset
    landing, riser_limit = stair['landingLength'], stair['maxRiser']
    if not (high > low and stair['width'] > 1 and riser_limit > 0 and landing > 0 and length > 2*landing+1):
        raise ValueError('Invalid source flight section')
    steps = math.ceil((high-low)/riser_limit)
    tread = (length-2*landing)/steps
    riser = (high-low)/steps
    spans = [(0, landing, low)] + [(landing+(i-1)*tread, landing+i*tread, low+i*riser)
             for i in range(1, steps+1)] + [(length-landing, length, high)]
    return dict(length=length, low=low, high=high, steps=steps, tread=tread, riser=riser,
                tx=(b['x']-a['x'])/length, tz=(b['z']-a['z'])/length, spans=spans)


def flight_height(stair, profile, along):
    step = max(0, min(profile['steps'], math.ceil((along-stair['landingLength'])/profile['tread']-1e-7)))
    return profile['low']+step*profile['riser']


def flight_footprint(stair, profile, lo=0, hi=None, padding=.18):
    hi = profile['length'] if hi is None else hi
    a = stair['from']
    point = lambda d: [a['x']+profile['tx']*d, a['z']+profile['tz']*d]
    return LineString([point(lo), point(hi)]).buffer(stair['width']/2+padding, cap_style=2)


def compile_floor_section(level, public, ground, blocked, source_voids, host_interior,
                          stairs, elevations, *, public_access=None, facility_overlays=None,
                          support_extent=None,
                          finish_offset=.1, slab_thickness=.22, clearance=2.4):
    if not all(math.isfinite(v) and v > 0 for v in [slab_thickness, clearance]):
        raise ValueError('Invalid floor section dimensions')
    # Source permission may extend beyond a coarse architectural envelope.
    # Finished upper floors still belong inside their assembled host. Ground
    # approaches can provide a separate explicit extent; it is not an upper-
    # floor balcony permission. Keep source intent separate for later binding.
    extent = host_interior if support_extent is None else support_extent
    extent = exact_polygonal(extent)
    if not extent.covers(public):
        public = public.intersection(extent)
    floor_y = elevations[level]+finish_offset
    slab_depth = slab_thickness+finish_offset
    incoming, required, flights = [], [], []
    for stair in stairs:
        profile = stepped_profile(stair, elevations, finish_offset)
        if not profile['low'] < floor_y <= profile['high']:
            continue
        footprint = flight_footprint(stair, profile)
        incoming.append(footprint)
        # Include one riser and a small longitudinal margin so the authored
        # profile remains conservative across the established 1mm source grid.
        envelope = clearance+stair['maxRiser']+.02
        needed = [(lo, hi) for lo, hi, y in profile['spans']
                  if y+envelope > floor_y-slab_depth and y-TREAD_THICKNESS < floor_y+envelope]
        if needed:
            lo = min(p[0] for p in needed)-.02
            hi = max(p[1] for p in needed)+.02
            required.append(flight_footprint(stair, profile, lo, hi, padding=.184))
        flights.append((stair, profile, footprint))
    full = unary_union(incoming)
    if full.is_empty:
        return dict(support=public, void=Polygon(), recovery=Polygon(), bindings=[],
                    restoredSquareMetres=0, incoming=0)
    # A schematic facility/shaft drawing can overlap a separately authorized
    # public stair contact. Its source claim, existing public surface and
    # stepped-flight clearance must all agree before a floor is restored.
    authorized = exact_polygonal(public_access if public_access is not None else Polygon()).intersection(exact_polygonal(public))
    facilities = exact_polygonal(facility_overlays if facility_overlays is not None else Polygon())
    hard_blocked = exact_polygonal(blocked).difference(facilities.intersection(authorized))
    permitted = exact_polygonal(public).intersection(exact_polygonal(ground).union(authorized)).difference(hard_blocked)
    permitted = permitted.difference(exact_polygonal(source_voids).difference(authorized)).intersection(exact_polygonal(host_interior))
    recovery = exact_polygonal(full.difference(exact_polygonal(unary_union(required))).intersection(permitted))
    # Preserve the original shaft/landing join outside recovered regions.
    # Snapping the complete shaft a second time shifts its oblique end cap
    # away from the actual tread and can split full-body support by <1mm.
    effective = full.difference(recovery)
    support = public.difference(effective)
    bindings = []
    for stair, profile, footprint in flights:
        for part in polygon_parts(recovery.intersection(footprint)):
            along = [(x-stair['from']['x'])*profile['tx']+(z-stair['from']['z'])*profile['tz']
                     for x, z in part.exterior.coords]
            lo, hi = max(0, min(along)-.012), min(profile['length'], max(along)+.012)
            low_y, high_y = flight_height(stair, profile, lo), flight_height(stair, profile, hi)
            above = floor_y-slab_depth-high_y
            below = low_y-TREAD_THICKNESS-floor_y
            relationship = 'floor-above-flight' if above >= clearance-1e-6 else 'floor-below-flight' if below >= clearance-1e-6 else None
            if relationship is None:
                raise ValueError(f'Invalid recovered section {level}/{stair["id"]}: {above}, {below}')
            bindings.append(dict(level=level, connectorId=stair['id'], along=[lo, hi],
                                 relationship=relationship, referenceClearance=above if relationship=='floor-above-flight' else below))
    return dict(support=support, void=effective, recovery=recovery, bindings=bindings,
                restoredSquareMetres=recovery.area, incoming=len(flights))
