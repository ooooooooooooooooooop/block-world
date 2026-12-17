"""Extract Changsha rail stations, railway lines, viaduct segments, and out-of-bounds exits from Hunan OSM PBF.

Output schema: changsha-transit/v1 (UTF-8 without BOM, deterministic across runs).
Read-only input: data/raw/hunan-latest.osm.pbf, data/raw/hunan-latest.osm.source.json, data/world-manifest.json.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
import osmium  # noqa: E402

EARTH_RADIUS_M = 6_371_008.8
MANIFEST_PATH = ROOT / 'data' / 'world-manifest.json'
PBF_REL = Path('data/raw/hunan-latest.osm.pbf')
SOURCE_PATH = ROOT / 'data' / 'raw' / 'hunan-latest.osm.source.json'
OUT_PATH = ROOT / 'data' / 'transit' / 'rail-changsha.json'

EXCLUDED_RELATION_KEYWORDS = ('旧线', '磁浮', '支线废弃', '废弃', '轻轨', '单轨', '有轨电车')
EXCLUDED_STATION_TYPES = {'subway', 'monorail', 'light_rail', 'tram', 'miniature'}

# Known Changzhutan intercity stations inside the Changsha world bounds (for service tagging when OSM omits train/network tags)
INTERCITY_STATION_NAMES = {
    '长沙', '树木岭', '香樟路', '湘府路', '洞井', '先锋', '芙蓉南', '暮云',
    '开福寺', '观沙岭', '八方山', '谷山', '尖山', '麓谷', '长沙西',
}
HSR_STATION_NAMES = {'长沙南', '长沙西'}
CONVENTIONAL_STATION_NAMES = {'长沙', '长沙东', '捞刀河', '新开铺', '黑石铺', '大托铺', '望城', '望城西'}


def round_num(value: float, digits: int = 2) -> float:
    v = round(float(value), digits)
    return 0.0 if v == 0.0 else v


def make_projector(origin: dict):
    lon0 = float(origin['lon'])
    lat0 = float(origin['lat'])
    cos0 = math.cos(math.radians(lat0))

    def to_world(lon: float, lat: float) -> tuple[float, float]:
        x = math.radians(lon - lon0) * EARTH_RADIUS_M * cos0
        z = -math.radians(lat - lat0) * EARTH_RADIUS_M
        return x, z

    def to_geo(x: float, z: float) -> tuple[float, float]:
        lon = lon0 + (x / (EARTH_RADIUS_M * cos0)) * 180.0 / math.pi
        lat = lat0 - (z / EARTH_RADIUS_M) * 180.0 / math.pi
        return lon, lat

    return to_world, to_geo


def point_in_bounds(x: float, z: float, bounds: dict, pad: float = 0.0) -> bool:
    return (
        bounds['minX'] - pad <= x <= bounds['maxX'] + pad
        and bounds['minZ'] - pad <= z <= bounds['maxZ'] + pad
    )


def clip_segment_to_bounds(p0: tuple[float, float], p1: tuple[float, float], bounds: dict):
    """Liang-Barsky segment clip against world AABB.

    Returns (clipped_p0, clipped_p1, entry_edge, exit_edge) or None if outside.
    Edges are 'west' (minX), 'east' (maxX), 'north' (minZ), 'south' (maxZ).
    """
    x0, z0 = p0
    x1, z1 = p1
    dx = x1 - x0
    dz = z1 - z0
    t0, t1 = 0.0, 1.0
    entry_edge = None
    exit_edge = None

    checks = (
        (-dx, x0 - bounds['minX'], 'west'),
        (dx, bounds['maxX'] - x0, 'east'),
        (-dz, z0 - bounds['minZ'], 'north'),
        (dz, bounds['maxZ'] - z0, 'south'),
    )
    for p, q, edge in checks:
        if p == 0.0:
            if q < 0.0:
                return None
        else:
            r = q / p
            if p < 0.0:
                if r > t1:
                    return None
                if r > t0:
                    t0 = r
                    entry_edge = edge
            else:
                if r < t0:
                    return None
                if r < t1:
                    t1 = r
                    exit_edge = edge

    cx0 = x0 + t0 * dx
    cz0 = z0 + t0 * dz
    cx1 = x0 + t1 * dx
    cz1 = z0 + t1 * dz
    return (cx0, cz0), (cx1, cz1), entry_edge if t0 > 0.0 else None, exit_edge if t1 < 1.0 else None


def classify_service(rel_tags: dict, way_tags_list: list[dict]) -> str:
    name = rel_tags.get('name', '') or ''
    if rel_tags.get('highspeed') == 'yes' or '高速' in name or '高铁' in name:
        return 'high-speed'
    if '长沙南' in name and '联络线' in name:
        return 'high-speed'
    if '城际' in name or rel_tags.get('service') == 'commuter':
        return 'intercity'
    hs_ways = sum(1 for wt in way_tags_list if wt.get('highspeed') == 'yes')
    if way_tags_list and hs_ways * 2 >= len(way_tags_list):
        return 'high-speed'
    return 'conventional'


def parse_maxspeed_kmh(tags: dict, service: str) -> int:
    raw = tags.get('maxspeed', '')
    if raw:
        digits = ''.join(ch for ch in raw if ch.isdigit())
        if digits:
            val = int(digits)
            if 20 <= val <= 400:
                return val
    if service == 'high-speed':
        return 300
    if service == 'intercity':
        return 160
    return 120


def classify_structure(tags: dict) -> str:
    if tags.get('tunnel') in ('yes', 'building_passage', 'avalanche_protector'):
        return 'tunnel'
    if tags.get('bridge') in ('yes', 'viaduct', 'cantilever', 'movable'):
        return 'viaduct'
    if tags.get('embankment') == 'yes':
        return 'embankment'
    return 'surface'


def unit_dir(a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
    dx = b[0] - a[0]
    dz = b[1] - a[1]
    d = math.hypot(dx, dz)
    if d < 1e-6:
        return (0.0, 0.0)
    return (dx / d, dz / d)


def chain_ways(ordered_way_ids: list[int], way_map: dict) -> list[list[dict]]:
    """Assemble connected chains of ways without folding parallel double-tracks into U-turns."""
    chains: list[list[dict]] = []
    seen = set()

    def close(a, b):
        return math.hypot(a[0] - b[0], a[1] - b[1]) <= 12.0

    def smooth_join(prev_pts, next_pts):
        d0 = unit_dir(prev_pts[-2], prev_pts[-1])
        d1 = unit_dir(next_pts[0], next_pts[1])
        return (d0[0] * d1[0] + d0[1] * d1[1]) > -0.35

    for wid in ordered_way_ids:
        if wid in seen or wid not in way_map:
            continue
        seen.add(wid)
        w = way_map[wid]
        pts = w['points']
        if len(pts) < 2:
            continue

        placed = False
        for cur in reversed(chains):
            tail_pts = cur[-1]['points']
            if close(tail_pts[-1], pts[0]) and smooth_join(tail_pts, pts):
                cur.append(w)
                placed = True
                break
            if close(tail_pts[-1], pts[-1]):
                rev_pts = list(reversed(pts))
                if smooth_join(tail_pts, rev_pts):
                    rev = dict(w)
                    rev['points'] = rev_pts
                    cur.append(rev)
                    placed = True
                    break
            if len(cur) == 1:
                head_pts = cur[0]['points']
                if close(head_pts[0], pts[0]):
                    rev0_pts = list(reversed(head_pts))
                    if smooth_join(rev0_pts, pts):
                        rev0 = dict(cur[0])
                        rev0['points'] = rev0_pts
                        cur[0] = rev0
                        cur.append(w)
                        placed = True
                        break
                if close(head_pts[0], pts[-1]):
                    rev0_pts = list(reversed(head_pts))
                    rev_pts = list(reversed(pts))
                    if smooth_join(rev0_pts, rev_pts):
                        rev0 = dict(cur[0])
                        rev0['points'] = rev0_pts
                        cur[0] = rev0
                        rev = dict(w)
                        rev['points'] = rev_pts
                        cur.append(rev)
                        placed = True
                        break

        if not placed:
            chains.append([w])

    return chains


def simplify_polyline(points: list[tuple[float, float]], tolerance_m: float = 1.2) -> list[tuple[float, float]]:
    """Deterministic Douglas-Peucker simplification to keep JSON compact while preserving curves."""
    if len(points) <= 2:
        return points
    x0, z0 = points[0]
    x1, z1 = points[-1]
    dx = x1 - x0
    dz = z1 - z0
    seg_len = math.hypot(dx, dz)

    max_dist = -1.0
    max_idx = 0
    for i in range(1, len(points) - 1):
        px, pz = points[i]
        if seg_len < 1e-6:
            d = math.hypot(px - x0, pz - z0)
        else:
            d = abs(dz * px - dx * pz + x1 * z0 - z1 * x0) / seg_len
        if d > max_dist:
            max_dist = d
            max_idx = i

    if max_dist > tolerance_m:
        left = simplify_polyline(points[: max_idx + 1], tolerance_m)
        right = simplify_polyline(points[max_idx:], tolerance_m)
        return left[:-1] + right
    return [points[0], points[-1]]


def polyline_length(points: list[tuple[float, float]]) -> float:
    total = 0.0
    for i in range(1, len(points)):
        total += math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    return total


def project_point_onto_polyline(px: float, pz: float, points: list[tuple[float, float]]) -> tuple[float, float]:
    """Return (min_distance_m, along_distance_m) for a point projected onto a polyline."""
    best_dist = float('inf')
    best_along = 0.0
    acc = 0.0
    for i in range(1, len(points)):
        ax, az = points[i - 1]
        bx, bz = points[i]
        dx = bx - ax
        dz = bz - az
        seg_len_sq = dx * dx + dz * dz
        seg_len = math.sqrt(seg_len_sq)
        if seg_len_sq < 1e-9:
            t = 0.0
        else:
            t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / seg_len_sq))
        cx = ax + t * dx
        cz = az + t * dz
        d = math.hypot(px - cx, pz - cz)
        if d < best_dist:
            best_dist = d
            best_along = acc + t * seg_len
        acc += seg_len
    return best_dist, best_along


def infer_remote_terminal(edge: str, from_name: str, to_name: str, is_start_side: bool, line_name: str) -> str:
    local_hubs = ('长沙', '长沙南', '长沙西', '长沙东', '暮云', '捞刀河')
    from_remote = from_name and from_name not in local_hubs
    to_remote = to_name and to_name not in local_hubs
    if from_remote and to_remote:
        # Use geographic bearing of major corridors when both terminals are outside Changsha
        if edge in ('north', 'east') and any(k in from_name for k in ('北京', '上海', '石门')):
            return from_name
        if edge in ('south', 'west') and any(k in to_name for k in ('广州', '昆明', '株洲', '湘潭')):
            return to_name
        if edge in ('west', 'north') and any(k in from_name for k in ('重庆', '石门', '常德')):
            return from_name
        if edge in ('east', 'south') and any(k in to_name for k in ('厦门', '广州', '株洲')):
            return to_name
        return from_name if is_start_side else to_name
    if from_remote:
        return from_name
    if to_remote:
        return to_name
    return f'{line_name}({edge})'


def slugify_line_id(rel_id: int, service: str) -> str:
    return f'rail-{service}-rel-{rel_id}'


def extract() -> dict:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    source_meta = json.loads(SOURCE_PATH.read_text(encoding='utf-8'))
    origin = manifest['origin']
    bounds = manifest['bounds']
    to_world, to_geo = make_projector(origin)

    prev_cwd = Path.cwd()
    os.chdir(ROOT)
    try:
        # Pass 1: collect rail stations inside bounds and candidate railway route relations
        raw_stations: dict[int, dict] = {}
        raw_relations: dict[int, dict] = {}
        candidate_way_ids: set[int] = set()

        for obj in (
            osmium.FileProcessor(str(PBF_REL))
            .with_filter(osmium.filter.EmptyTagFilter())
            .with_filter(osmium.filter.KeyFilter('railway', 'route'))
        ):
            if obj.is_node():
                rw = obj.tags.get('railway')
                if rw not in ('station', 'halt'):
                    continue
                st_type = obj.tags.get('station', '')
                if st_type in EXCLUDED_STATION_TYPES or obj.tags.get('subway') == 'yes' or obj.tags.get('monorail') == 'yes':
                    continue
                if not obj.location.valid():
                    continue
                x, z = to_world(obj.location.lon, obj.location.lat)
                if not point_in_bounds(x, z, bounds):
                    continue
                tags = dict(obj.tags)
                name = tags.get('name') or tags.get('name:zh') or ''
                if not name:
                    continue
                raw_stations[int(obj.id)] = {
                    'osmId': int(obj.id),
                    'name': name,
                    'nameEn': tags.get('name:en', ''),
                    'railway': rw,
                    'lon': round_num(obj.location.lon, 6),
                    'lat': round_num(obj.location.lat, 6),
                    'x': round_num(x, 2),
                    'z': round_num(z, 2),
                    'operator': tags.get('operator', ''),
                    'network': tags.get('network', ''),
                    'tags': {k: tags[k] for k in sorted(tags) if k in ('railway', 'train', 'highspeed', 'usage', 'uic_ref', 'ref')},
                }
            elif obj.is_relation():
                if obj.tags.get('type') != 'route' or obj.tags.get('route') != 'railway':
                    continue
                name = obj.tags.get('name', '') or ''
                if not name or any(bad in name for bad in EXCLUDED_RELATION_KEYWORDS):
                    continue
                way_ids = [int(m.ref) for m in obj.members if m.type == 'w']
                node_ids = [int(m.ref) for m in obj.members if m.type == 'n']
                if not way_ids:
                    continue
                raw_relations[int(obj.id)] = {
                    'osmId': int(obj.id),
                    'name': name,
                    'tags': dict(obj.tags),
                    'wayIds': way_ids,
                    'nodeIds': node_ids,
                }
                candidate_way_ids.update(way_ids)

        # Pass 2: fetch geometry and tags of candidate ways
        way_map: dict[int, dict] = {}
        for obj in (
            osmium.FileProcessor(str(PBF_REL))
            .with_locations()
            .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        ):
            wid = int(obj.id)
            if wid not in candidate_way_ids:
                continue
            pts = []
            for nd in obj.nodes:
                if nd.location.valid():
                    pts.append(to_world(nd.location.lon, nd.location.lat))
            if len(pts) < 2:
                continue
            wtags = dict(obj.tags)
            way_map[wid] = {
                'osmId': wid,
                'points': pts,
                'tags': wtags,
                'structure': classify_structure(wtags),
            }
    finally:
        os.chdir(prev_cwd)

    # Assemble lines intersecting world bounds
    lines_out = []
    viaduct_segments_out = []
    station_services: dict[int, set[str]] = {sid: set() for sid in raw_stations}
    station_lines: dict[int, set[str]] = {sid: set() for sid in raw_stations}

    for rel_id in sorted(raw_relations):
        rel = raw_relations[rel_id]
        member_ways = [way_map[wid] for wid in rel['wayIds'] if wid in way_map]
        if not member_ways:
            continue

        # Check intersection with world bounds & collect clipped segments and exits
        clipped_ways: dict[int, dict] = {}
        raw_exits = []
        for w in member_ways:
            pts = w['points']
            clipped_runs: list[list[tuple[float, float]]] = []
            current_run: list[tuple[float, float]] = []
            for i in range(1, len(pts)):
                res = clip_segment_to_bounds(pts[i - 1], pts[i], bounds)
                if res is None:
                    if len(current_run) >= 2:
                        clipped_runs.append(current_run)
                    current_run = []
                    continue
                cp0, cp1, entry_edge, exit_edge = res
                if entry_edge is not None:
                    raw_exits.append((entry_edge, cp0, True))
                if exit_edge is not None:
                    raw_exits.append((exit_edge, cp1, False))
                if not current_run:
                    current_run = [cp0, cp1]
                else:
                    if math.hypot(current_run[-1][0] - cp0[0], current_run[-1][1] - cp0[1]) > 0.5:
                        if len(current_run) >= 2:
                            clipped_runs.append(current_run)
                        current_run = [cp0, cp1]
                    else:
                        current_run.append(cp1)
            if len(current_run) >= 2:
                clipped_runs.append(current_run)

            if clipped_runs:
                # Keep the longest clipped run for this way
                best_run = max(clipped_runs, key=polyline_length)
                clipped_ways[w['osmId']] = {
                    'osmId': w['osmId'],
                    'points': best_run,
                    'tags': w['tags'],
                    'structure': w['structure'],
                }

        if not clipped_ways:
            continue

        service = classify_service(rel['tags'], [w['tags'] for w in clipped_ways.values()])
        line_id = slugify_line_id(rel_id, service)
        ordered_in_bounds = [wid for wid in rel['wayIds'] if wid in clipped_ways]
        chains = chain_ways(ordered_in_bounds, clipped_ways)
        if not chains:
            continue

        # Build chain polylines and select primary track (longest chain)
        chain_polys = []
        for ch in chains:
            merged_pts: list[tuple[float, float]] = []
            for w in ch:
                for pt in w['points']:
                    if not merged_pts or math.hypot(merged_pts[-1][0] - pt[0], merged_pts[-1][1] - pt[1]) > 0.25:
                        merged_pts.append(pt)
            if len(merged_pts) >= 2:
                chain_polys.append((polyline_length(merged_pts), merged_pts, ch))

        if not chain_polys:
            continue
        chain_polys.sort(key=lambda item: item[0], reverse=True)
        primary_len, primary_raw_pts, primary_ways = chain_polys[0]
        if primary_len < 50.0:
            continue

        primary_pts = simplify_polyline(primary_raw_pts, tolerance_m=1.5)
        primary_len = polyline_length(primary_pts)

        # Extract structure spans (viaduct/tunnel/surface) along the primary ways
        structure_counts = {'viaduct': 0, 'tunnel': 0, 'embankment': 0, 'surface': 0}
        for w in primary_ways:
            st = w['structure']
            structure_counts[st] = structure_counts.get(st, 0) + 1
            if st == 'viaduct':
                vpts = simplify_polyline(w['points'], tolerance_m=1.5)
                vlen = polyline_length(vpts)
                if vlen >= 25.0:
                    viaduct_segments_out.append({
                        'id': f'{line_id}-viaduct-way-{w["osmId"]}',
                        'lineId': line_id,
                        'lineName': rel['name'],
                        'service': service,
                        'osmWayId': w['osmId'],
                        'lengthMeters': round_num(vlen, 2),
                        'points': [[round_num(p[0], 2), round_num(p[1], 2)] for p in vpts],
                    })

        # Deduplicate out-of-bounds exits (double tracks exit side-by-side within ~250m)
        from_name = rel['tags'].get('from', '') or ''
        to_name = rel['tags'].get('to', '') or ''
        exits_dedup = []
        for edge, pt, is_start_side in raw_exits:
            if any(e['edge'] == edge and math.hypot(e['exitPoint']['x'] - pt[0], e['exitPoint']['z'] - pt[1]) < 300.0 for e in exits_dedup):
                continue
            lon, lat = to_geo(pt[0], pt[1])
            remote = infer_remote_terminal(edge, from_name, to_name, is_start_side, rel['name'])
            exits_dedup.append({
                'edge': edge,
                'exitPoint': {
                    'x': round_num(pt[0], 2),
                    'z': round_num(pt[1], 2),
                    'lon': round_num(lon, 6),
                    'lat': round_num(lat, 6),
                },
                'remoteTerminal': remote,
                'direction': 'inbound' if is_start_side else 'outbound',
                'sellable': False,
                'ambientOnly': True,
            })
        exits_dedup.sort(key=lambda e: (e['edge'], e['exitPoint']['x'], e['exitPoint']['z']))

        # Associate in-bounds stations with this line
        rel_node_set = set(rel['nodeIds'])
        matched_stops = []
        for sid, st in raw_stations.items():
            dist_m, along_m = project_point_onto_polyline(st['x'], st['z'], primary_pts)
            in_rel = sid in rel_node_set
            # Require either explicit relation membership or close geometric proximity + service compatibility
            if in_rel or dist_m <= 380.0:
                sname = st['name']
                if service == 'intercity' and not in_rel and sname not in INTERCITY_STATION_NAMES:
                    continue
                if service == 'high-speed' and not in_rel and sname not in HSR_STATION_NAMES:
                    continue
                if service == 'conventional' and not in_rel and sname not in CONVENTIONAL_STATION_NAMES:
                    continue
                matched_stops.append({
                    'stationId': f'rail-station-{sid}',
                    'osmId': sid,
                    'name': sname,
                    'distanceMeters': round_num(along_m, 2),
                    'snapDistanceMeters': round_num(dist_m, 2),
                    'inBounds': True,
                })
                station_services[sid].add(service)
                station_lines[sid].add(line_id)

        matched_stops.sort(key=lambda s: (s['distanceMeters'], s['osmId']))

        maxspeed_kmh = max(
            (parse_maxspeed_kmh(w['tags'], service) for w in primary_ways),
            default=parse_maxspeed_kmh(rel['tags'], service),
        )

        lines_out.append({
            'id': line_id,
            'osmRelationId': rel_id,
            'name': rel['name'],
            'nameEn': rel['tags'].get('name:en', ''),
            'service': service,
            'from': from_name,
            'to': to_name,
            'operator': rel['tags'].get('operator', ''),
            'maxSpeedKmh': maxspeed_kmh,
            'lengthMeters': round_num(primary_len, 2),
            'wayCount': len(clipped_ways),
            'primaryWayCount': len(primary_ways),
            'structureCounts': structure_counts,
            'sellable': service == 'intercity',
            'stops': matched_stops,
            'outOfBounds': exits_dedup,
            'polyline': [[round_num(p[0], 2), round_num(p[1], 2)] for p in primary_pts],
        })

    # Finalize stations list (sorted deterministically by osmId)
    stations_out = []
    for sid in sorted(raw_stations):
        st = raw_stations[sid]
        svcs = set(station_services[sid])
        if st['name'] in INTERCITY_STATION_NAMES:
            svcs.add('intercity')
        if st['name'] in HSR_STATION_NAMES:
            svcs.add('high-speed')
        if st['name'] in CONVENTIONAL_STATION_NAMES:
            svcs.add('conventional')
        if not svcs:
            svcs.add('conventional')
        stations_out.append({
            'id': f'rail-station-{sid}',
            'osmId': sid,
            'name': st['name'],
            'nameEn': st['nameEn'],
            'railway': st['railway'],
            'services': sorted(svcs),
            'lineIds': sorted(station_lines[sid]),
            'inBounds': True,
            'position': {'x': st['x'], 'z': st['z']},
            'geo': {'lon': st['lon'], 'lat': st['lat']},
            'operator': st['operator'],
            'network': st['network'],
        })

    viaduct_segments_out.sort(key=lambda v: (v['lineId'], v['osmWayId']))

    return {
        'schema': 'changsha-transit/v1',
        'kind': 'rail',
        'source': {
            'osmPbf': 'data/raw/hunan-latest.osm.pbf',
            'osmSha256': source_meta.get('sha256', ''),
            'retrievedAt': source_meta.get('retrievedAt', ''),
            'license': source_meta.get('license', 'ODbL-1.0'),
            'attribution': source_meta.get('attribution', '© OpenStreetMap contributors / Geofabrik'),
        },
        'origin': {'lon': float(origin['lon']), 'lat': float(origin['lat'])},
        'bounds': {
            'minX': round_num(bounds['minX'], 2),
            'maxX': round_num(bounds['maxX'], 2),
            'minZ': round_num(bounds['minZ'], 2),
            'maxZ': round_num(bounds['maxZ'], 2),
        },
        'farePolicy': {
            'currency': 'CNY',
            'intercity': {
                'verified': False,
                'reason': 'fare-unverified',
                'basis': 'Changzhutan intercity point-to-point 12306 official fares not yet verified in local dataset; ticket purchase blocked with fare-unverified until official table is loaded.',
            },
            'highSpeed': {
                'sellable': False,
                'ambientOnly': True,
                'reason': 'out-of-bounds-ambient-only',
                'basis': 'High-speed rail destinations lie outside the Changsha world bounds and run as deterministic ambient schedules only.',
            },
            'conventional': {
                'sellable': False,
                'ambientOnly': True,
                'reason': 'out-of-bounds-ambient-only',
            },
        },
        'stats': {
            'stationCount': len(stations_out),
            'lineCount': len(lines_out),
            'intercityLineCount': sum(1 for ln in lines_out if ln['service'] == 'intercity'),
            'highSpeedLineCount': sum(1 for ln in lines_out if ln['service'] == 'high-speed'),
            'conventionalLineCount': sum(1 for ln in lines_out if ln['service'] == 'conventional'),
            'viaductSegmentCount': len(viaduct_segments_out),
            'outOfBoundsExitCount': sum(len(ln['outOfBounds']) for ln in lines_out),
        },
        'stations': stations_out,
        'lines': lines_out,
        'viaductSegments': viaduct_segments_out,
    }


def main() -> int:
    payload = extract()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + '\n'
    raw = text.encode('utf-8')
    OUT_PATH.write_bytes(raw)
    digest = hashlib.sha256(raw).hexdigest()
    st = payload['stats']
    print(
        f'Wrote {OUT_PATH.relative_to(ROOT)} ({len(raw):,} bytes, sha256={digest}) '
        f'stations={st["stationCount"]} lines={st["lineCount"]} '
        f'(intercity={st["intercityLineCount"]}, high-speed={st["highSpeedLineCount"]}, conventional={st["conventionalLineCount"]}) '
        f'viaducts={st["viaductSegmentCount"]} exits={st["outOfBoundsExitCount"]}'
    )
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
