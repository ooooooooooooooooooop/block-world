"""Source-wide hydro surfaces. Metres in the existing EGM96 world datum.

OSM supplies extent/type/flow direction, not the missing water-level survey.
DEM estimates are explicit, shoreline-constrained models, never ele claims.
"""
from bisect import bisect_right
import math
from statistics import median
from collections import defaultdict
import hashlib
import heapq
import json
from pathlib import Path

from shapely import set_precision
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union


def polygons(geometry):
    if geometry.is_empty:
        return []
    if geometry.geom_type == 'Polygon':
        return [geometry]
    return [p for g in getattr(geometry, 'geoms', []) for p in polygons(g)]


def lines(geometry):
    if geometry.is_empty:
        return []
    if geometry.geom_type == 'LineString':
        return [geometry]
    return [p for g in getattr(geometry, 'geoms', []) for p in lines(g)]


def is_open_water(tags):
    return tags.get('natural') == 'water' or tags.get('waterway') == 'riverbank' or tags.get('landuse') in {'reservoir', 'basin'}


def water_kind(tags):
    return tags.get('water') or ('river' if tags.get('waterway') == 'riverbank' else tags.get('waterway')) or tags.get('landuse') or 'standing-unknown'


def mapped_envelope(records):
    # A centerline approximation must not paint across a mapped island hole.
    return unary_union([Polygon(p.exterior) for row in records for p in polygons(row['geometry'])])


def unmapped_channel(line, width, envelope, boundary):
    # Remove mapped centerline reaches BEFORE buffering. Buffering first leaves
    # invented strips outside a narrow measured bank even if the line is mapped.
    reaches = lines(line.difference(envelope))
    buffered = unary_union([reach.buffer(width/2, cap_style='flat', join_style='round') for reach in reaches])
    exposed = set_precision(buffered.intersection(boundary).difference(envelope), .01)
    # Offset curves identify the two genuine banks; flat end caps and clipping
    # cuts are open connections. Intersecting these floating curves with the
    # rounded polygon deletes long banks whenever rounding moves them outside.
    # Select complete edges of the FINAL water polygon instead, within the
    # maximum displacement of its centimetre quantization. Both consumers then
    # share exactly the same edge, including curved reaches and inner rings.
    source_banks = unary_union([reach.offset_curve(width/2, quad_segs=16) for reach in reaches] +
                               [reach.offset_curve(-width/2, quad_segs=16) for reach in reaches])
    return exposed, canonical_bank_lines(exposed, source_banks)


def canonical_bank_lines(geometry, source_banks, grid_size=.01):
    """Align source banks to canonical polygon edges, excluding new cut edges."""
    if geometry.is_empty or source_banks.is_empty:
        return LineString()
    from shapely import prepare
    corridor = source_banks.buffer(grid_size / math.sqrt(2) + 1e-8)
    prepare(corridor)
    edges = []
    for ring in [ring for part in polygons(geometry) for ring in lines(part.boundary)]:
        for a, b in zip(ring.coords, list(ring.coords)[1:]):
            edge = LineString([a, b])
            if edge.length > 1e-9 and corridor.covers(edge):
                edges.append(edge)
    return unary_union(edges)


def channel_ground_cuts(records, boundary):
    """Close exposed dry-ground cuts without adding walls across water joins.

    A buffered channel's flat end is not a surveyed bank. Only portions on the
    exterior of the COMPLETE water union need a soil face; portions inside
    another channel/lake remain open. Production clipping edges also stay open.
    This derived solid boundary does not participate in water-level estimates.
    """
    # Source clipping can retain zero-area lines in a GeometryCollection. Only
    # polygonal parts become rendered water, so only those parts own solid cuts.
    extents = [unary_union([set_precision(p, 0) for p in polygons(b['geometry'])]) for b in records]
    outline = unary_union(extents).boundary
    production_edge = set_precision(boundary, .01).boundary
    for body, extent in zip(records, extents):
        if body['shapeBasis']['method'] != 'OSM-centerline-buffer-estimate':
            continue
        if extent.is_empty:
            body['cutGeometry'] = LineString()
            continue
        edge = extent.boundary.intersection(outline)
        # Union intersections can recompute a bank endpoint a few ULPs off its
        # original collinear segment. A sub-micrometre corridor removes those
        # coincident banks reliably, avoiding duplicate soil/revetment faces.
        bank = set_precision(body['shoreGeometry'], 0).buffer(1e-7)
        body['cutGeometry'] = edge.difference(bank).difference(production_edge)


def exclude_open_water(geometry, mask):
    # A fixed-grid left operand silently snaps newly created intersection
    # vertices even against a floating mask. JSON consumers lose that precision
    # metadata, exposing overlaps. Both operands must use floating precision.
    return set_precision(geometry, 0).difference(set_precision(mask, 0))


def decreasing_fit(values):
    """Equal-weight isotonic regression; retain measured variation downhill."""
    blocks = []
    for value in values:
        blocks.append([value, 1])
        while len(blocks) > 1 and blocks[-2][0] < blocks[-1][0]:
            b, a = blocks.pop(), blocks.pop()
            blocks.append([(a[0]*a[1]+b[0]*b[1])/(a[1]+b[1]), a[1]+b[1]])
    return [value for value, count in blocks for _ in range(count)]


def flow_chain(body, waterways):
    """Longest directed centerline chain; preserve OSM way direction."""
    candidates = []
    for row in waterways:
        if not row['geometry'].intersects(body['geometry']):
            continue
        for segment in lines(row['geometry'].intersection(body['geometry'])):
            if segment.length > 1:
                candidates.append({**row, 'geometry': segment})
    if not candidates:
        return None, []
    named = {}
    for row in candidates:
        if row.get('name'):
            named[row['name']] = named.get(row['name'], 0) + row['geometry'].length
    main_name = body.get('name') if body.get('name') in named else max(named, key=named.get, default=None)
    candidates = [r for r in candidates if not r.get('name') or r.get('name') == main_name]
    outgoing = {}
    key = lambda p: (round(p[0], 4), round(p[1], 4))
    for i, row in enumerate(candidates):
        outgoing.setdefault(key(row['geometry'].coords[0]), []).append(i)
    memo = {}
    def longest(node, visiting):
        if node in memo:
            return memo[node]
        if node in visiting:
            return 0, []
        best = (0, [])
        for i in outgoing.get(node, []):
            segment = candidates[i]['geometry']
            length, chain = longest(key(segment.coords[-1]), visiting | {node})
            if segment.length + length > best[0]:
                best = segment.length + length, [i, *chain]
        memo[node] = best
        return best
    _, chosen = max((longest(node, set()) for node in outgoing), key=lambda v: v[0])
    coords, source_keys = [], []
    for i in chosen:
        row = candidates[i]
        coords.extend(list(row['geometry'].coords)[int(bool(coords)):])
        source_keys.append(row['sourceKey'])
    return LineString(coords), list(dict.fromkeys(source_keys))


def surface_height(surface, x, z):
    if surface['mode'] == 'level':
        return surface['level']
    points = surface['points']
    best_distance, height = math.inf, None
    for a, b in zip(points, points[1:]):
        dx, dz = b[0]-a[0], b[2]-a[2]
        t = min(1, max(0, ((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz or 1)))
        distance = (x-a[0]-dx*t)**2+(z-a[2]-dz*t)**2
        if distance < best_distance:
            best_distance, height = distance, a[1]+(b[1]-a[1])*t
    return height


def make_surface(body, waterways, sample_raw, sample_ground, grid_step=64):
    geometry = body['geometry']
    shore = body['shoreGeometry']
    shore_samples = []
    for ring in lines(shore):
        n = max(1, math.ceil(ring.length / 16))
        shore_samples.extend(ring.interpolate(i/n, normalized=True) for i in range(n+1))
        # DEM minima can occur at a source vertex or a terrain triangle edge,
        # between equally spaced samples. Include both exact breakline sets.
        for a, b in zip(ring.coords, list(ring.coords)[1:]):
            dx, dz = b[0]-a[0], b[1]-a[1]
            cuts = [0, 1]
            for v, d in [(a[0], dx), (a[1], dz), (a[0]+a[1], dx+dz)]:
                if abs(d) < 1e-12:
                    continue
                for k in range(math.floor(min(v, v+d)/grid_step)+1, math.ceil(max(v, v+d)/grid_step)):
                    cuts.append((k*grid_step-v)/d)
            shore_samples.extend(Point(a[0]+dx*t, a[1]+dz*t) for t in cuts)
    min_x, min_z, max_x, max_z = geometry.bounds
    spacing = max(24, math.sqrt((max_x-min_x)*(max_z-min_z)/1200))
    samples = []
    x = min_x+spacing/2
    while x < max_x:
        z = min_z+spacing/2
        while z < max_z:
            if geometry.contains(Point(x, z)):
                samples.append(sample_raw(x, z))
            z += spacing
        x += spacing
    if not samples:
        point = geometry.representative_point()
        samples.append(sample_raw(point.x, point.y))
    source = {'method': 'shore-constrained-HGT-estimate', 'datum': 'EGM96', 'units': 'metres',
              'surveyed': False, 'rawInteriorRange': [round(min(samples), 3), round(max(samples), 3)],
              'rawInteriorMedian': round(median(samples), 3), 'interiorSamples': len(samples),
              'shoreSamples': len(shore_samples), 'clearanceBelowBank': .1}
    chain, centerline_sources = flow_chain(body, waterways) if body['kind'] in {'river', 'stream', 'canal', 'ditch', 'drain'} else (None, [])
    if chain is None:
        cap = min((sample_ground(p.x, p.y)-.1 for p in shore_samples), default=median(samples))
        level = round(min(median(samples), cap), 3)
        return {'mode': 'level', 'level': level, 'basis': source,
                'flowDefinition': 'standing water' if body['kind'] not in {'river', 'stream', 'canal', 'ditch', 'drain'} else 'centerline unavailable; level estimate retained'}
    n = max(1, math.ceil(chain.length/128))
    stations = [chain.length*i/n for i in range(n+1)]
    coords = [chain.interpolate(s) for s in stations]
    raw = [sample_raw(p.x, p.y) for p in coords]
    fitted = decreasing_fit([median(raw[max(0, i-2):i+3]) for i in range(len(raw))])
    caps = [math.inf] * len(raw)
    for point in shore_samples:
        s = chain.project(point)
        i = min(len(stations)-2, max(0, bisect_right(stations, s)-1))
        cap = sample_ground(point.x, point.y)-.1
        caps[i], caps[i+1] = min(caps[i], cap), min(caps[i+1], cap)
    previous = math.inf
    values = []
    for y, cap in zip(fitted, caps):
        previous = min(y, cap, previous)
        values.append(previous)
    return {'mode': 'flow-profile', 'points': [[round(p.x, 4), round(y, 3), round(p.y, 4)] for p, y in zip(coords, values)],
            'centerlineSourceKeys': centerline_sources, 'flowDefinition': 'OSM-directed longest main channel; transverse level, downstream non-increasing',
            'basis': source}


# Shared bank contract (R46). The terrain grid itself carries the bank, so the
# rendered ground, walking, roads and building datums use one surface. Heights
# are metres above the local shared water model; these are game-production
# rules, not surveyed embankment heights. Freeboard equals the level model's
# clearance below the sampled bank, so an already-consistent shore is untouched.
BANK_FREEBOARD = .1
BANK_REVETMENT = {'river': 4.0, 'canal': 3.0}
BANK_STANDING_REVETMENT = 1.0
BANK_GRADE = 3.0
BANK_MAX_GRADE_WIDTH = 192.0


def bank_model(source_resolution=None, shore_resolution=None):
    model = {'freeboard': BANK_FREEBOARD, 'revetmentByKind': BANK_REVETMENT, 'otherRevetment': BANK_STANDING_REVETMENT,
            'gradeHorizontalPerVertical': BANK_GRADE, 'maxGradeWidth': BANK_MAX_GRADE_WIDTH,
            'definition': 'terrain-grid vertices of rendered triangles meeting a source shore are clamped between water+freeboard and water+revetment; other vertices ease back to the DEM over |DEM-clamped|*grade metres of shore distance (smoothstep)',
            'surveyed': False}
    if source_resolution is not None:
        model.update({'sourceGridResolution': source_resolution, 'shoreGridResolution': shore_resolution,
                      'refinement': 'subdivide the existing source triangles near shores; source field and water levels retained; distant chunks keep source grid'})
    return model


def bank_limits(water_y, kind):
    floor = water_y + BANK_FREEBOARD
    return floor, max(floor, water_y + BANK_REVETMENT.get(kind, BANK_STANDING_REVETMENT))


def bank_height(base, limits, distance, plateau):
    """limits: (floor, cap) of every body whose shore is within the plateau, or the nearest one."""
    floor = max(f for f, _ in limits)
    cap = max(floor, max(c for _, c in limits))
    near = min(cap, max(floor, base))
    if distance <= plateau:
        return near
    width = min(BANK_MAX_GRADE_WIDTH, abs(base - near) * BANK_GRADE)
    if distance >= plateau + width:
        return base
    u = (distance - plateau) / width
    return near + (base - near) * u * u * (3 - 2 * u)


class BankedTerrain:
    """Bank-shaped heights for the shared terrain grid.

    A vertex is clamped when any rendered triangle containing it (the shared
    (a,c,b)/(b,c,d) layout) meets a source shoreline, so every triangle that
    shows a shore has all corners within the bank limits: the visible lip is at
    most the revetment height instead of the raw DEM gap. Decisions use global
    grid indices; a vertex on a chunk edge gets the same height on both sides.
    Other vertices ease back to the DEM by distance to the nearest shore.
    """
    def __init__(self, bodies, base_grid, size, resolution, *, source_resolution=None):
        """base_grid(ix, iz, gx, gz) -> source DEM height at that grid vertex, or None."""
        from shapely import STRtree
        self.size, self.resolution, self.cells = size, resolution, resolution - 1
        self.step = size / self.cells
        self.source_resolution = source_resolution or resolution
        if self.source_resolution < 2 or resolution < self.source_resolution or (resolution-1) % (self.source_resolution-1):
            raise ValueError('Shore grid must be an aligned subdivision of the source grid')
        self.source_grid = base_grid
        if self.source_resolution != resolution:
            from building_assets import sample_grid_height
            ratio = (self.source_resolution-1) / (resolution-1)
            self.base_grid = lambda ix, iz, gx, gz: sample_grid_height(gx*ratio, gz*ratio, self.source_resolution,
                                                                    lambda a, b: base_grid(ix, iz, a, b))
        else:
            self.base_grid = base_grid
        # A source bank only shapes ground in chunks that actually contain the
        # produced water: the same rule as chunk shoreLines (chunk_shores runs
        # only for cells the water intersects), so terrain and rendered bank
        # faces agree. Bank lines left in cells where the water was clipped away
        # are not visible shores.
        from shapely import prepare
        self.bodies, pieces, owners = [], [], []
        for body in bodies:
            geometry, shore = body['geometry'], body.get('bankGeometry', body['shoreGeometry'])
            if geometry.is_empty or shore.is_empty:
                continue
            x0, z0, x1, z1 = geometry.bounds
            prepare(geometry)
            index = None
            for iz in range(math.floor(z0 / size), math.floor(z1 / size) + 1):
                for ix in range(math.floor(x0 / size), math.floor(x1 / size) + 1):
                    cell = box(ix * size, iz * size, (ix + 1) * size, (iz + 1) * size)
                    if not geometry.intersects(cell):
                        continue
                    for line in lines(shore.intersection(cell)):
                        if line.length > .01:
                            if index is None:
                                index = len(self.bodies)
                                self.bodies.append(body)
                            pieces.append(line)
                            owners.append(index)
        self.shore_owner = owners
        self.shore_tree = STRtree(pieces)
        self.cache, self.reach, self.profiles = {}, {}, {}
        self.adjusted_points = 0
        self.clamped_points = 0
        self.adjusted_by_body = {}

    def chunk(self, ix, iz):
        key = (ix, iz)
        if key in self.cache:
            return self.cache[key]
        import numpy as np
        from shapely import points, polygons
        n, step = self.cells, self.step
        x0, z0 = ix * n, iz * n
        # Vertices on a chunk's far edge are owned by the neighbour's origin index;
        # read them from this chunk's own last row/column so a missing neighbour
        # does not drop an existing chunk.
        base = {(gx, gz): self.base_grid(ix, iz, gx - x0, gz - z0) for gz in range(z0, z0 + n + 1) for gx in range(x0, x0 + n + 1)}
        if any(h is None for h in base.values()):
            self.cache[key] = None
            return None
        # Triangles of the cells around this chunk, including a one-cell ring so
        # edge vertices see the neighbouring chunk's triangles too.
        corners, rings = [], []
        for cz in range(z0 - 1, z0 + n + 1):
            for cx in range(x0 - 1, x0 + n + 1):
                a, b, c, d = (cx, cz), (cx + 1, cz), (cx, cz + 1), (cx + 1, cz + 1)
                for tri in ((a, c, b), (b, c, d)):
                    corners.append(tri)
                    rings.append([(gx * step, gz * step) for gx, gz in tri])
        hits = self.shore_tree.query(polygons(np.array(rings)), predicate='intersects') if self.bodies else [[], []]
        touching = {}
        for t, j in zip(hits[0], hits[1]):
            for vertex in corners[int(t)]:
                if vertex in base:
                    touching.setdefault(vertex, set()).add(self.shore_owner[int(j)])
        free = [v for v in base if v not in touching]
        nearest = {}
        if free and self.bodies:
            pairs, distances = self.shore_tree.query_nearest(points(np.array([(gx * step, gz * step) for gx, gz in free])),
                                                             max_distance=BANK_MAX_GRADE_WIDTH, return_distance=True)
            for i, j, d in zip(pairs[0], pairs[1], distances):
                nearest.setdefault(free[int(i)], (self.shore_owner[int(j)], float(d)))
        limits = lambda j, x, z: bank_limits(self.water_height(j, x, z), self.bodies[j]['kind'])
        heights = []
        for gz in range(z0, z0 + n + 1):
            for gx in range(x0, x0 + n + 1):
                h, x, z = base[(gx, gz)], gx * step, gz * step
                if (gx, gz) in touching:
                    owners = sorted(touching[(gx, gz)])
                    adjusted = bank_height(h, [limits(j, x, z) for j in owners], 0.0, 0.0)
                    self.clamped_points += 1
                elif (gx, gz) in nearest:
                    j, distance = nearest[(gx, gz)]
                    owners = [j]
                    adjusted = bank_height(h, [limits(j, x, z)], distance, 0.0)
                else:
                    owners, adjusted = [], h
                if abs(adjusted - h) > .005:
                    self.adjusted_points += 1
                    for j in owners:
                        source = self.bodies[j].get('sourceKey')
                        self.adjusted_by_body[source] = self.adjusted_by_body.get(source, 0) + 1
                # Preserve interpolated edge heights when a refined neighbour
                # meets a coarse source chunk. Rounding back to centimetres
                # would put fine edge vertices off the coarse straight edge.
                heights.append(round(adjusted, 6 if self.source_resolution != self.resolution else 2))
        self.cache[key] = heights
        return heights

    def water_height(self, j, x, z):
        """surface_height with the profile segments in arrays (one numpy pass, same result)."""
        import numpy as np
        surface = self.bodies[j]['surface']
        if surface['mode'] == 'level':
            return surface['level']
        if j not in self.profiles:
            p = np.array(surface['points'], dtype=float)
            a, b = p[:-1], p[1:]
            d = b - a
            self.profiles[j] = (a, d, np.where((d[:, 0]**2 + d[:, 2]**2) == 0, 1.0, d[:, 0]**2 + d[:, 2]**2))
        a, d, length2 = self.profiles[j]
        t = np.clip(((x - a[:, 0]) * d[:, 0] + (z - a[:, 2]) * d[:, 2]) / length2, 0, 1)
        distance = (x - a[:, 0] - d[:, 0] * t)**2 + (z - a[:, 2] - d[:, 2] * t)**2
        i = int(np.argmin(distance))
        return float(a[i, 1] + d[i, 1] * t[i])

    def near_water(self, ix, iz):
        """Whether any kept shore piece can reach this chunk's vertices (clamp ring or grade)."""
        key = (ix, iz)
        if key not in self.reach:
            pad = self.step + BANK_MAX_GRADE_WIDTH
            cell = box(ix * self.size - pad, iz * self.size - pad, (ix + 1) * self.size + pad, (iz + 1) * self.size + pad)
            self.reach[key] = bool(len(self.shore_tree.query(cell))) if self.bodies else False
        return self.reach[key]

    def grid_height(self, ix, iz, gx, gz):
        # Most sampled chunks (roads/graph across the whole source region) are
        # far from any shore: read the DEM vertex directly, as before R46.
        if not self.near_water(ix, iz):
            return self.base_grid(ix, iz, gx, gz)
        heights = self.chunk(ix, iz)
        return None if heights is None else heights[gz * self.resolution + gx]

    def export_terrain(self, ix, iz):
        resolution = self.resolution if self.near_water(ix, iz) else self.source_resolution
        if resolution == self.resolution:
            heights = self.chunk(ix, iz)
        else:
            heights = [self.source_grid(ix, iz, gx, gz) for gz in range(resolution) for gx in range(resolution)]
            if any(h is None for h in heights):
                return None
        return None if heights is None else {'size': self.size, 'resolution': resolution, 'heights': heights}


HYDRAULIC_TYPES = {'dam', 'weir', 'waterfall', 'lock_gate', 'sluice_gate'}
JUNCTION_TOLERANCE = .05
CONTROL_TOLERANCE = 2.0
BANK_JOIN_PLAN_TOLERANCE = .015
BANK_JOIN_HEIGHT_TOLERANCE = .025


def water_layer(tags):
    value = tags.get('layer')
    if value is None:return 1 if tags.get('bridge') not in {None, '', 'no'} else 0
    try:return int(value) if str(int(value)) == str(value).strip() else None
    except (ValueError, TypeError):return None


def read_hydraulic_controls(raw, pbf_path, receipt_path, project):
    """Reuse the cached PBF for control nodes omitted by named-POI extraction."""
    import osmium
    payload = Path(pbf_path).read_bytes()
    digest = hashlib.sha256(payload).hexdigest()
    receipt = json.loads(Path(receipt_path).read_text(encoding='utf-8-sig'))
    if digest != receipt.get('actualSha256', receipt.get('sha256')):
        raise ValueError('Hydraulic control PBF source hash mismatch')
    controls = []
    def is_control(tags):
        return tags.get('waterway') in HYDRAULIC_TYPES or tags.get('lock') == 'yes' or tags.get('natural') == 'waterfall'
    for row in raw.get('ways', []):
        if is_control(row.get('tags', {})) and len(row.get('nodes', [])) >= 2:
            controls.append({'sourceKey': f'way/{row["id"]}', 'tags': dict(row['tags']),
                             'geometry': LineString([project(n[1], n[2]) for n in row['nodes']])})
    source = osmium.io.FileBuffer(payload, Path(pbf_path).suffix.lstrip('.'))
    processor = osmium.FileProcessor(source, osmium.osm.NODE).with_filter(osmium.filter.TagFilter(
        *[('waterway', kind) for kind in sorted(HYDRAULIC_TYPES)], ('lock', 'yes'), ('natural', 'waterfall')))
    for node in processor:
        if node.location.valid():
            controls.append({'sourceKey': f'node/{node.id}', 'tags': dict(node.tags),
                             'geometry': Point(project(float(node.lon), float(node.lat)))})
    return controls, digest


def reconcile_water_junctions(records, waterways, controls=()):
    """Greatest downstream-nonincreasing estimate under the original HGT caps.

    Equality binds only an actual shared OSM node at an outflow/inflow pair.
    All lowerings propagate together; area, row order and chunk load are irrelevant.
    """
    rivers = sorted((r for r in records if r['surface']['mode'] == 'flow-profile'), key=lambda r: r['sourceKey'])
    sources = {row['sourceKey']: row for row in waterways}
    bindings = defaultdict(lambda: {'in': [], 'out': []})
    offsets, values, originals, estimated = {}, [], {}, {}
    for i, body in enumerate(rivers):
        points = body['surface']['points'];offsets[i] = len(values)
        estimated[i] = body['surface'].get('basis', {}).get('surveyed') is False
        if len(points) < 2 or any(len(p) != 3 or not all(math.isfinite(v) for v in p) for p in points):raise ValueError('Invalid directed water profile')
        original = body['surface'].get('continuity', {}).get('unconstrainedPoints', points)
        if len(original) != len(points) or any(a[0] != b[0] or a[2] != b[2] for a,b in zip(points,original)):raise ValueError('Water profile estimate has a different coordinate frame')
        originals[i] = [list(p) for p in original];values.extend(p[1] for p in original)
        for side, point in [('in', points[0]), ('out', points[-1])]:
            nodes = {}
            for key in body['surface'].get('centerlineSourceKeys', []):
                source = sources.get(key, {})
                for node_id, x, z in source.get('sourceNodes', []):
                    if math.hypot(x-point[0], z-point[2]) <= JUNCTION_TOLERANCE:
                        nodes[node_id] = {'profile': i, 'point': point, 'xy': [x, z], 'sourceTags': source.get('tags', {})}
            for node_id, binding in nodes.items():bindings[node_id][side].append(binding)
    parent = list(range(len(values)))
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]];i = parent[i]
        return i
    def union(a, b):
        a, b = find(a), find(b)
        if a != b:parent[max(a, b)] = min(a, b)
    accepted, blocked = [], []
    for node_id, ends in sorted(bindings.items()):
        for a in ends['out']:
            for b in ends['in']:
                i, j = a['profile'], b['profile']
                if i == j:continue
                left, right = rivers[i], rivers[j]
                record = {'nodeId': node_id, 'from': left['sourceKey'], 'to': right['sourceKey'], 'xy': a['xy'],
                          'beforeDeltaMeters': originals[j][0][1]-originals[i][-1][1]}
                reason = None
                if water_layer(a['sourceTags']) is None or water_layer(a['sourceTags']) != water_layer(b['sourceTags']):reason = 'different-or-unresolved-source-layer'
                elif any(r['surface'].get('basis', {}).get('surveyed') is not False for r in [left, right]):reason = 'non-estimated-surface'
                nearby = [c['sourceKey'] for c in controls if c['geometry'].distance(Point(a['xy'])) <= CONTROL_TOLERANCE]
                if nearby:reason = 'mapped-hydraulic-control'
                if reason:blocked.append({**record, 'reason': reason, 'controls': sorted(nearby)});continue
                accepted.append(record)
                union(offsets[i]+len(originals[i])-1, offsets[j])
    best, edges = {}, defaultdict(set)
    for i, cap in enumerate(values):
        node = find(i);best[node] = min(best.get(node, math.inf), cap)
    for i, body in enumerate(rivers):
        if not estimated[i]:continue
        for k in range(len(body['surface']['points'])-1):
            a, b = find(offsets[i]+k), find(offsets[i]+k+1)
            if a != b:edges[a].add(b)
    queue = [(cap, node) for node, cap in best.items()];heapq.heapify(queue)
    while queue:
        cap, node = heapq.heappop(queue)
        if cap != best[node]:continue
        for target in sorted(edges[node]):
            if best[target] > cap:best[target] = cap;heapq.heappush(queue, (cap, target))
    by_key = {r['sourceKey']: r for r in rivers}
    for i, body in enumerate(rivers):
        if not estimated[i]:continue
        surface = body['surface']
        for k, point in enumerate(surface['points']):point[1] = best[find(offsets[i]+k)]
        drops = [a[1]-b[1] for a, b in zip(originals[i], surface['points'])]
        surface['continuity'] = {'method': 'shared-OSM-node; directed-minimum-cap-propagation', 'unconstrainedPoints': originals[i],
                                 'changedPoints': sum(d > 1e-6 for d in drops), 'maximumLoweringMeters': max(drops, default=0), 'surveyed': False}
    for record in accepted:
        a, b = by_key[record['from']], by_key[record['to']]
        record['level'] = a['surface']['points'][-1][1]
        record['afterDeltaMeters'] = b['surface']['points'][0][1]-record['level']
    return {'schemaVersion': 1, 'method': 'shared source node at directed profile endpoints; original HGT upper bounds',
            'nodeMatchMetres': JUNCTION_TOLERANCE, 'hydraulicControlExclusionMetres': CONTROL_TOLERANCE,
            'connections': accepted, 'blocked': blocked, 'controlCount': len(controls),
            'changedProfiles': [b['sourceKey'] for b in rivers if b['surface'].get('continuity', {}).get('changedPoints')]}


def derive_bank_continuations(records, hydrology, controls=()):
    """Separate source partitions from dry-land banks at VERIFIED flow joins.

    Original shoreGeometry remains the input of the HGT estimate. bankGeometry
    drives both the terrain and visible bank. Independent water, different
    levels/layers and mapped hydraulic controls keep their existing boundaries.
    """
    bodies = {b['sourceKey']: b for b in records};removed = defaultdict(list);nodes = defaultdict(set)
    for body in records:
        for key in ['bankGeometry', 'joinGeometry', 'continuationNodes']:body.pop(key, None)
    report = {'method': 'verified source-node flow continuation; internal bank role removed',
              'planToleranceMetres': BANK_JOIN_PLAN_TOLERANCE, 'heightToleranceMetres': BANK_JOIN_HEIGHT_TOLERANCE,
              'controlExclusionMetres': CONTROL_TOLERANCE, 'removed': [], 'retained': []}
    for connection in sorted(hydrology.get('connections', []), key=lambda c: (c['nodeId'], c['from'], c['to'])):
        pair = [bodies[connection[k]] for k in ['from', 'to']]
        tags = [b.get('sourceTags', {}) for b in pair]
        reason = None
        if any(b['surface']['mode'] != 'flow-profile' or b['surface'].get('basis', {}).get('surveyed') is not False for b in pair):reason = 'non-estimated-flow-surface'
        elif water_layer(tags[0]) is None or water_layer(tags[0]) != water_layer(tags[1]):reason = 'different-or-unresolved-source-layer'
        if reason:
            report['retained'].append({'nodeId': connection['nodeId'], 'sources': [b['sourceKey'] for b in pair], 'reason': reason});continue
        extents = [unary_union([set_precision(p, 0) for p in polygons(b['geometry'])]) for b in pair]
        if any(g.is_empty for g in extents):continue
        # Test both source lines against the same *interior*. Intersecting each
        # line with only the other source misses its nearly coincident twin
        # after centimetre quantization, leaving a complete wall in the scene.
        # The negative buffer excludes real exterior shores and source lines
        # lying outside the serialized water union as well as tiny edge slivers.
        interior = unary_union(extents).buffer(-BANK_JOIN_PLAN_TOLERANCE)
        for i, body in enumerate(pair):
            candidate = set_precision(body['shoreGeometry'], 0).intersection(interior)
            near = [c for c in controls if c['geometry'].distance(candidate) <= CONTROL_TOLERANCE] if not candidate.is_empty else []
            if near:
                candidate = candidate.difference(unary_union([c['geometry'].buffer(CONTROL_TOLERANCE) for c in near]))
                report['retained'].append({'nodeId': connection['nodeId'], 'source': body['sourceKey'], 'reason': 'mapped-hydraulic-control', 'controls': sorted(c['sourceKey'] for c in near)})
            for line in lines(candidate):
                if line.length <= .01:continue
                n = max(1, math.ceil(line.length));points = [line.interpolate(k/n, normalized=True) for k in range(n+1)]
                delta = max(abs(surface_height(body['surface'], p.x, p.y)-surface_height(pair[1-i]['surface'], p.x, p.y)) for p in points)
                row = {'nodeId': connection['nodeId'], 'source': body['sourceKey'], 'other': pair[1-i]['sourceKey'], 'length': line.length, 'maximumWaterDeltaMetres': delta}
                if delta > BANK_JOIN_HEIGHT_TOLERANCE:
                    report['retained'].append({**row, 'reason': 'different-local-water-level'});continue
                removed[body['sourceKey']].append(line);nodes[body['sourceKey']].add(connection['nodeId']);report['removed'].append(row)
    for key, parts in removed.items():
        body = bodies[key];body['joinGeometry'] = unary_union(parts)
        body['bankGeometry'] = set_precision(body['shoreGeometry'], 0).difference(body['joinGeometry'].buffer(1e-7))
        body['continuationNodes'] = sorted(nodes[key])
    return report


def validate_water_continuity(catalog):
    bodies = {b['sourceKey']: b for b in catalog['bodies']}
    for body in bodies.values():
        surface = body['surface']
        if surface['mode'] != 'flow-profile':continue
        points = surface['points']
        if len(points) < 2 or any(len(p) != 3 or not all(math.isfinite(v) for v in p) for p in points):raise ValueError('Invalid directed water profile')
        if any(a[1] < b[1]-1e-6 for a, b in zip(points, points[1:])):raise ValueError('Water profile rises downstream: '+body['sourceKey'])
        original = surface.get('continuity', {}).get('unconstrainedPoints')
        if original is not None and (len(points) != len(original) or any(a[0] != b[0] or a[2] != b[2] or a[1] > b[1]+1e-6 for a,b in zip(points,original))):
            raise ValueError('Water reconciliation changed the source frame or raised an estimate: '+body['sourceKey'])
    for connection in catalog.get('hydrology', {}).get('connections', []):
        a, b = bodies[connection['from']]['surface']['points'][-1], bodies[connection['to']]['surface']['points'][0]
        if abs(a[1]-b[1]) > 1e-6 or abs(a[1]-connection['level']) > 1e-6:raise ValueError('Water junction has inconsistent levels')
    hydrology = catalog.get('hydrology', {})
    links = {(c['nodeId'], c['from'], c['to']) for c in hydrology.get('connections', [])}
    for row in hydrology.get('bankContinuations', {}).get('removed', []):
        if ((row['nodeId'], row['source'], row['other']) not in links and
                (row['nodeId'], row['other'], row['source']) not in links):
            raise ValueError('Bank continuation has no verified source-node connection')
        if (not math.isfinite(row['length']) or row['length'] <= .01 or
                not math.isfinite(row['maximumWaterDeltaMetres']) or not 0 <= row['maximumWaterDeltaMetres'] <= BANK_JOIN_HEIGHT_TOLERANCE):
            raise ValueError('Bank continuation has invalid geometry or surface tolerance')


def validate_bank_continuation_payload(chunk, catalog):
    """Both bank consumers retain the source boundary and verified join basis."""
    allowed = defaultdict(set)
    for row in catalog.get('hydrology', {}).get('bankContinuations', {}).get('removed', []):
        allowed[row['source']].add(row['nodeId'])
    for water in chunk['water']:
        if not water.get('waterJoinLines'):continue
        if (not water.get('sourceShoreLines') or not water.get('continuationNodes') or
                not set(water['continuationNodes']) <= allowed[water['sourceKey']]):
            raise ValueError('Chunk water join lost its source boundary or connection basis')
        original = unary_union([LineString(l) for l in water['sourceShoreLines']])
        bank = unary_union([LineString(l) for l in water['shoreLines']])
        join = unary_union([LineString(l) for l in water['waterJoinLines']])
        combined = unary_union([bank, join])
        # Serialized bank endpoints are rounded to 4 decimals; preserve the
        # established mask precision rather than snapping either source frame.
        if (original.difference(combined.buffer(.0002)).length > .011 or
                combined.difference(original.buffer(.0002)).length > .011):
            raise ValueError('Derived bank/continuation no longer partitions the source shore')
        if any(bank.distance(line.interpolate(.5, normalized=True)) < .0002 for line in lines(join) if line.length > .01):
            raise ValueError('Internal water continuation still produces an exposed bank')


def prepare_water_bodies(records, waterways, sample_raw, sample_ground, *, controls=(), hydrology=None):
    for body in records:
        body['surface'] = make_surface(body, waterways, sample_raw, sample_ground)
    result = reconcile_water_junctions(records, waterways, controls)
    if hydrology is not None:hydrology.update(result)
    return records


def body_claim(body):
    return {key: body[key] for key in ('sourceKey', 'name', 'kind', 'sourceTags', 'shapeBasis', 'surface')}


def chunk_shores(body, cell, *, source=False):
    geometry = body['shoreGeometry'] if source else body.get('bankGeometry', body['shoreGeometry'])
    return [[[round(x, 4), round(z, 4)] for x, z in line.coords] for line in lines(geometry.intersection(cell)) if line.length > .01]


def chunk_water_joins(body, cell):
    return [[[x, z] for x, z in line.coords] for line in lines(body.get('joinGeometry', LineString()).intersection(set_precision(cell, 0))) if line.length > .001]


def chunk_ground_cuts(body, cell):
    return [[[x, z] for x, z in line.coords] for line in lines(body.get('cutGeometry', LineString()).intersection(set_precision(cell, 0))) if line.length > .001]


def validate_water_mask_payload(chunk):
    """Validate serialized consumer coordinates, without GEOS precision metadata."""
    if not chunk['water']:
        return
    polygon = lambda area: Polygon(area['polygon'], area.get('holes', []))
    water = unary_union([polygon(area) for area in chunk['water']])
    dry = unary_union([polygon(area) for area in chunk['dryGround']])
    size = chunk['terrain']['size']
    cell = box(chunk['ix']*size, chunk['iz']*size, (chunk['ix']+1)*size, (chunk['iz']+1)*size)
    if dry.intersection(water).area + cell.symmetric_difference(dry.union(water)).area > .001:
        raise ValueError('Serialized water and dry ground no longer partition the chunk: '+chunk.get('key', '?'))
    if any(polygon(area).intersection(water).area > .001 for area in chunk['landuse']):
        raise ValueError('Serialized land cover overlaps open water: '+chunk.get('key', '?'))
    for area in chunk['water']:
        for line in area.get('groundCutLines', []):
            if not water.boundary.buffer(.008).covers(LineString(line)):
                raise ValueError('Ground cut crosses the open water interior: '+chunk.get('key', '?'))
