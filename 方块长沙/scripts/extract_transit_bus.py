"""Extract Changsha urban bus routes and stops from the local Hunan OSM PBF.

Schema: changsha-transit/v1 (UTF-8 without BOM, deterministic output).
Reads only data/raw/hunan-latest.osm.pbf and data/world-manifest.json.
Never fabricates road geometry across OSM way gaps; records gaps honestly.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
import osmium  # noqa: E402

SCHEMA_VERSION = 'changsha-transit/v1'
EARTH_RADIUS_M = 6_371_008.8
MIN_PLAYABLE_NODE_RATIO = 0.5
STOP_ROLES = {
    'stop',
    'stop_entry_only',
    'stop_exit_only',
    'platform',
    'platform_entry_only',
    'platform_exit_only',
}
PATH_WAY_ROLES = {'', 'forward', 'backward'}

RAW_PBF_REL = Path('data') / 'raw' / 'hunan-latest.osm.pbf'
MANIFEST_PATH = ROOT / 'data' / 'world-manifest.json'
OUTPUT_PATH = ROOT / 'data' / 'transit' / 'bus-changsha.json'

# Deterministic Changsha bus fleet livery palette (authored-local fallback when OSM omits colour).
DAKECHENG_COLOUR = '#1e6fd9'
LISHAN_COLOUR = '#c8372d'
TRUNK_FLEET_PALETTE = (
    '#18866b',  # Changsha new-energy teal-green
    '#2166ac',  # Xiangjiang electric blue
    '#2a7f62',  # Yuelu eco green
    '#d97724',  # Micro-circulation amber
    '#3b6ea5',  # Urban trunk cobalt
)

EXCLUDE_KEYWORDS = ('橘子洲', '观光', '旅游服务', '景区', '机场大巴', '城际')
INCLUDE_KEYWORDS = ('长沙公交', '大科城')


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def to_world(lon: float, lat: float, origin_lon: float, origin_lat: float, cos_lat0: float) -> tuple[float, float]:
    x = math.radians(lon - origin_lon) * EARTH_RADIUS_M * cos_lat0
    z = -math.radians(lat - origin_lat) * EARTH_RADIUS_M
    return x, z


def chunk_key_of(x: float, z: float, chunk_size: float) -> str:
    return f'{math.floor(x / chunk_size)}_{math.floor(z / chunk_size)}'


def round2(value: float) -> float:
    val = round(float(value), 2)
    return 0.0 if val == 0.0 else val


def round6(value: float) -> float:
    val = round(float(value), 6)
    return 0.0 if val == 0.0 else val


def normalize_hex_colour(raw: str | None) -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip()
    if re.fullmatch(r'#[0-9a-fA-F]{6}', s):
        return s.lower()
    if re.fullmatch(r'[0-9a-fA-F]{6}', s):
        return '#' + s.lower()
    if re.fullmatch(r'#[0-9a-fA-F]{3}', s):
        return '#' + ''.join(ch * 2 for ch in s[1:].lower())
    return None


def derive_line_ref(tags: dict[str, str], master_tags: dict[str, str]) -> str:
    ref = (tags.get('ref') or master_tags.get('ref') or '').strip()
    if ref:
        return ref
    name = (tags.get('name') or master_tags.get('name') or '').strip()
    m = re.search(r'(大科城\d+|[A-Za-z]?\d+[A-Za-z]?|立珊)', name)
    return m.group(1) if m else name[:16]


def resolve_colour(line_ref: str, tags: dict[str, str], master_tags: dict[str, str]) -> tuple[str, str]:
    osm_colour = normalize_hex_colour(tags.get('colour') or master_tags.get('colour'))
    if osm_colour:
        return osm_colour, 'osm'
    if '大科城' in line_ref:
        return DAKECHENG_COLOUR, 'authored-changsha-fleet'
    if '立珊' in line_ref:
        return LISHAN_COLOUR, 'authored-changsha-fleet'
    digest = hashlib.sha256(line_ref.encode('utf-8')).digest()
    return TRUNK_FLEET_PALETTE[digest[0] % len(TRUNK_FLEET_PALETTE)], 'authored-changsha-fleet'


def is_changsha_urban_bus(tags: dict[str, str], master_tags: dict[str, str]) -> bool:
    if tags.get('type') != 'route' or tags.get('route') != 'bus':
        return False
    combined = ' '.join(
        filter(
            None,
            [
                tags.get('name', ''),
                tags.get('network', ''),
                tags.get('operator', ''),
                tags.get('ref', ''),
                master_tags.get('name', ''),
                master_tags.get('network', ''),
                master_tags.get('operator', ''),
                master_tags.get('ref', ''),
            ],
        )
    )
    if any(bad in combined for bad in EXCLUDE_KEYWORDS):
        return False
    return any(good in combined for good in INCLUDE_KEYWORDS)


def derive_headway(line_ref: str, stop_count: int) -> dict[str, object]:
    """Authored-local Changsha headway defaults, explicitly tagged as authored-local."""
    if '立珊' in line_ref:
        peak, off_peak, first_bus, last_bus = 6, 10, '06:00', '22:30'
    elif '大科城' in line_ref:
        peak, off_peak, first_bus, last_bus = 8, 12, '06:30', '21:30'
    elif stop_count >= 35:
        peak, off_peak, first_bus, last_bus = 8, 14, '06:00', '22:00'
    else:
        peak, off_peak, first_bus, last_bus = 7, 12, '06:00', '22:00'
    return {
        'firstBus': first_bus,
        'lastBus': last_bus,
        'offPeakMinutes': off_peak,
        'peakMinutes': peak,
        'source': 'authored-local',
    }


def stitch_ways(
    ordered_way_ids: list[int],
    way_nodes: dict[int, list[tuple[int, float, float]]],
    origin_lon: float,
    origin_lat: float,
    cos_lat0: float,
) -> tuple[list[list[list[float]]], list[dict[str, object]], float]:
    """Stitch ordered OSM ways into contiguous segments; record true gaps honestly."""
    valid_ways: list[tuple[int, list[tuple[int, float, float]]]] = []
    for wid in ordered_way_ids:
        pts = way_nodes.get(wid)
        if pts and len(pts) >= 2:
            valid_ways.append((wid, pts))

    if not valid_ways:
        return [], [], 0.0

    # Orient ways sequentially where shared endpoint node IDs allow exact topological join.
    oriented: list[tuple[int, list[tuple[int, float, float]]]] = []
    for idx, (wid, pts) in enumerate(valid_ways):
        if idx == 0:
            if len(valid_ways) > 1:
                next_pts = valid_ways[1][1]
                next_ends = {next_pts[0][0], next_pts[-1][0]}
                if pts[-1][0] in next_ends:
                    oriented.append((wid, pts))
                elif pts[0][0] in next_ends:
                    oriented.append((wid, list(reversed(pts))))
                else:
                    oriented.append((wid, pts))
            else:
                oriented.append((wid, pts))
        else:
            prev_end_id = oriented[-1][1][-1][0]
            if pts[0][0] == prev_end_id:
                oriented.append((wid, pts))
            elif pts[-1][0] == prev_end_id:
                oriented.append((wid, list(reversed(pts))))
            else:
                # Gap detected: do not fabricate a connecting line. Check next way to orient cleanly if possible.
                if idx + 1 < len(valid_ways):
                    next_pts = valid_ways[idx + 1][1]
                    next_ends = {next_pts[0][0], next_pts[-1][0]}
                    if pts[0][0] in next_ends and pts[-1][0] not in next_ends:
                        oriented.append((wid, list(reversed(pts))))
                    else:
                        oriented.append((wid, pts))
                else:
                    oriented.append((wid, pts))

    segments_nodes: list[list[tuple[int, float, float]]] = []
    gaps: list[dict[str, object]] = []
    current_seg: list[tuple[int, float, float]] = list(oriented[0][1])
    prev_wid = oriented[0][0]

    for wid, pts in oriented[1:]:
        if pts[0][0] == current_seg[-1][0]:
            current_seg.extend(pts[1:])
        else:
            from_node = current_seg[-1]
            to_node = pts[0]
            fx, fz = to_world(from_node[1], from_node[2], origin_lon, origin_lat, cos_lat0)
            tx, tz = to_world(to_node[1], to_node[2], origin_lon, origin_lat, cos_lat0)
            gap_m = math.hypot(tx - fx, tz - fz)
            gaps.append(
                {
                    'afterSegmentIndex': len(segments_nodes),
                    'from': [round2(fx), round2(fz)],
                    'fromNodeId': from_node[0],
                    'fromWayId': prev_wid,
                    'gapMeters': round2(gap_m),
                    'to': [round2(tx), round2(tz)],
                    'toNodeId': to_node[0],
                    'toWayId': wid,
                }
            )
            segments_nodes.append(current_seg)
            current_seg = list(pts)
        prev_wid = wid

    segments_nodes.append(current_seg)

    segments_world: list[list[list[float]]] = []
    total_length = 0.0
    for seg in segments_nodes:
        coords: list[list[float]] = []
        for _, lon, lat in seg:
            x, z = to_world(lon, lat, origin_lon, origin_lat, cos_lat0)
            rx, rz = round2(x), round2(z)
            if not coords or coords[-1][0] != rx or coords[-1][1] != rz:
                coords.append([rx, rz])
        if len(coords) >= 2:
            for a, b in zip(coords, coords[1:]):
                total_length += math.hypot(b[0] - a[0], b[1] - a[1])
            segments_world.append(coords)

    return segments_world, gaps, round2(total_length)


class RelationPass(osmium.SimpleHandler):
    def __init__(self) -> None:
        super().__init__()
        self.routes: list[tuple[int, dict[str, str], list[tuple[str, int, str]]]] = []
        self.master_by_route: dict[int, tuple[int, dict[str, str]]] = {}

    def relation(self, rel) -> None:
        tags = {t.k: t.v for t in rel.tags}
        rtype = tags.get('type')
        if rtype == 'route' and tags.get('route') == 'bus':
            members = [(str(m.type), int(m.ref), str(m.role or '')) for m in rel.members]
            self.routes.append((int(rel.id), tags, members))
        elif rtype == 'route_master' and tags.get('route_master') == 'bus':
            rid = int(rel.id)
            for m in rel.members:
                if str(m.type) == 'r':
                    self.master_by_route[int(m.ref)] = (rid, tags)


class GeometryPass(osmium.SimpleHandler):
    def __init__(self, way_ids: set[int], node_ids: set[int]) -> None:
        super().__init__()
        self.way_ids = way_ids
        self.node_ids = node_ids
        self.way_nodes: dict[int, list[tuple[int, float, float]]] = {}
        self.way_tags: dict[int, dict[str, str]] = {}
        self.nodes: dict[int, tuple[float, float, dict[str, str]]] = {}

    def node(self, n) -> None:
        nid = int(n.id)
        if nid in self.node_ids and n.location.valid():
            self.nodes[nid] = (float(n.lon), float(n.lat), {t.k: t.v for t in n.tags})

    def way(self, w) -> None:
        wid = int(w.id)
        if wid in self.way_ids:
            pts = [(int(nd.ref), float(nd.lon), float(nd.lat)) for nd in w.nodes if nd.location.valid()]
            if pts:
                self.way_nodes[wid] = pts
                self.way_tags[wid] = {t.k: t.v for t in w.tags}


def extract() -> dict[str, object]:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    playable_chunks = set(manifest['chunks'].keys())
    origin_lon = float(manifest['origin']['lon'])
    origin_lat = float(manifest['origin']['lat'])
    chunk_size = float(manifest['chunkSize'])
    cos_lat0 = math.cos(math.radians(origin_lat))

    pbf_abs = ROOT / RAW_PBF_REL
    if not pbf_abs.is_file():
        raise FileNotFoundError(f'Missing raw OSM PBF: {pbf_abs}')

    # Libosmium on Windows cannot open UTF-8 paths containing non-ASCII characters reliably;
    # switch to ROOT temporarily and open via ASCII relative path.
    prev_cwd = os.getcwd()
    try:
        os.chdir(ROOT)
        p1 = RelationPass()
        p1.apply_file(str(RAW_PBF_REL))

        candidate_routes = []
        needed_way_ids: set[int] = set()
        needed_node_ids: set[int] = set()
        for rid, tags, members in p1.routes:
            master_id, master_tags = p1.master_by_route.get(rid, (None, {}))
            if not is_changsha_urban_bus(tags, master_tags):
                continue
            candidate_routes.append((rid, tags, members, master_id, master_tags))
            for mt, mref, _role in members:
                if mt == 'w':
                    needed_way_ids.add(mref)
                elif mt == 'n':
                    needed_node_ids.add(mref)

        p2 = GeometryPass(needed_way_ids, needed_node_ids)
        p2.apply_file(str(RAW_PBF_REL), locations=True)
    finally:
        os.chdir(prev_cwd)

    stops_map: dict[str, dict[str, object]] = {}
    routes_out: list[dict[str, object]] = []
    excluded_below_threshold = 0

    for rid, tags, members, master_id, master_tags in sorted(candidate_routes, key=lambda item: item[0]):
        total_nodes = 0
        playable_nodes = 0
        path_way_ids: list[int] = []
        stop_entries: list[tuple[str, str, int, float, float, dict[str, str]]] = []

        for mt, mref, role in members:
            if mt == 'w' and role in PATH_WAY_ROLES and mref in p2.way_nodes:
                path_way_ids.append(mref)
                for _, lon, lat in p2.way_nodes[mref]:
                    x, z = to_world(lon, lat, origin_lon, origin_lat, cos_lat0)
                    total_nodes += 1
                    if chunk_key_of(x, z, chunk_size) in playable_chunks:
                        playable_nodes += 1
            elif mt == 'n' and mref in p2.nodes:
                lon, lat, ntags = p2.nodes[mref]
                is_stop_member = (
                    role in STOP_ROLES
                    or ntags.get('highway') == 'bus_stop'
                    or ntags.get('public_transport') in {'platform', 'stop_position'}
                )
                if is_stop_member:
                    x, z = to_world(lon, lat, origin_lon, origin_lat, cos_lat0)
                    total_nodes += 1
                    if chunk_key_of(x, z, chunk_size) in playable_chunks:
                        playable_nodes += 1
                    stop_entries.append((f'stop:node:{mref}', 'node', mref, lon, lat, ntags))
            elif mt == 'w' and role in STOP_ROLES and mref in p2.way_nodes:
                pts = p2.way_nodes[mref]
                lon = sum(p[1] for p in pts) / len(pts)
                lat = sum(p[2] for p in pts) / len(pts)
                wtags = p2.way_tags.get(mref, {})
                x, z = to_world(lon, lat, origin_lon, origin_lat, cos_lat0)
                total_nodes += 1
                if chunk_key_of(x, z, chunk_size) in playable_chunks:
                    playable_nodes += 1
                stop_entries.append((f'stop:way:{mref}', 'way', mref, lon, lat, wtags))

        ratio = (playable_nodes / total_nodes) if total_nodes > 0 else 0.0
        if ratio < MIN_PLAYABLE_NODE_RATIO:
            excluded_below_threshold += 1
            continue

        segments, gaps, length_m = stitch_ways(path_way_ids, p2.way_nodes, origin_lon, origin_lat, cos_lat0)
        if not segments:
            continue

        line_ref = derive_line_ref(tags, master_tags)
        colour, colour_source = resolve_colour(line_ref, tags, master_tags)
        route_id = f'bus:rel:{rid}'
        route_name = (tags.get('name') or master_tags.get('name') or f'长沙公交{line_ref}路').strip()
        operator = (tags.get('operator') or master_tags.get('operator') or '长沙公交集团').strip()
        network = (tags.get('network') or master_tags.get('network') or '长沙市区公交').strip()
        from_name = (tags.get('from') or '').strip()
        to_name = (tags.get('to') or '').strip()

        route_stop_ids: list[str] = []
        for sid, osm_type, osm_id, lon, lat, stags in stop_entries:
            x, z = to_world(lon, lat, origin_lon, origin_lat, cos_lat0)
            ckey = chunk_key_of(x, z, chunk_size)
            in_chunk = ckey in playable_chunks
            if sid not in stops_map:
                sname = (stags.get('name') or stags.get('name:zh') or f'公交站({osm_id})').strip()
                stops_map[sid] = {
                    'chunkKey': ckey,
                    'id': sid,
                    'inPlayableChunk': in_chunk,
                    'lat': round6(lat),
                    'lineRefs': set(),
                    'lon': round6(lon),
                    'name': sname,
                    'osmId': osm_id,
                    'osmType': osm_type,
                    'routeIds': set(),
                    'x': round2(x),
                    'z': round2(z),
                }
            stops_map[sid]['routeIds'].add(route_id)
            stops_map[sid]['lineRefs'].add(line_ref)
            if not route_stop_ids or route_stop_ids[-1] != sid:
                route_stop_ids.append(sid)

        if not from_name and route_stop_ids:
            from_name = str(stops_map[route_stop_ids[0]]['name'])
        if not to_name and route_stop_ids:
            to_name = str(stops_map[route_stop_ids[-1]]['name'])

        routes_out.append(
            {
                'colour': colour,
                'colourSource': colour_source,
                'from': from_name,
                'gaps': gaps,
                'headway': derive_headway(line_ref, len(route_stop_ids)),
                'id': route_id,
                'lengthMeters': length_m,
                'lineRef': line_ref,
                'name': route_name,
                'network': network,
                'operator': operator,
                'osmRelationId': rid,
                'playableNodeRatio': round(ratio, 4),
                'playableNodes': playable_nodes,
                'routeMasterId': master_id,
                'segments': segments,
                'stopIds': route_stop_ids,
                'to': to_name,
                'totalNodes': total_nodes,
            }
        )

    stops_out: list[dict[str, object]] = []
    for sid in sorted(stops_map.keys()):
        row = stops_map[sid]
        stops_out.append(
            {
                'chunkKey': row['chunkKey'],
                'id': row['id'],
                'inPlayableChunk': row['inPlayableChunk'],
                'lat': row['lat'],
                'lineRefs': sorted(row['lineRefs']),
                'lon': row['lon'],
                'name': row['name'],
                'osmId': row['osmId'],
                'osmType': row['osmType'],
                'routeIds': sorted(row['routeIds']),
                'x': row['x'],
                'z': row['z'],
            }
        )

    unique_lines = sorted({str(r['lineRef']) for r in routes_out})
    total_gaps = sum(len(r['gaps']) for r in routes_out)

    return {
        'fares': {
            'cardDiscountRate': 0.7,
            'currency': 'CNY',
            'fareYuan': 2,
            'model': 'flat',
            'note': '长沙常规市区公交实行一票制 2 元（整数元记账）；湘行一卡通/公交卡刷卡 7 折（1.4 元）待账本支持分后启用。',
        },
        'meta': {
            'excludedBelowPlayableRatio': excluded_below_threshold,
            'filter': {
                'excludeKeywords': list(EXCLUDE_KEYWORDS),
                'includeKeywords': list(INCLUDE_KEYWORDS),
                'minPlayableNodeRatio': MIN_PLAYABLE_NODE_RATIO,
            },
            'manifestFile': 'data/world-manifest.json',
            'manifestSha256': sha256_file(MANIFEST_PATH),
            'origin': {'lat': origin_lat, 'lon': origin_lon},
            'sourceFile': 'data/raw/hunan-latest.osm.pbf',
            'sourceSha256': sha256_file(pbf_abs),
            'stats': {
                'gaps': total_gaps,
                'lines': len(unique_lines),
                'routes': len(routes_out),
                'stops': len(stops_out),
            },
        },
        'routes': routes_out,
        'schema': SCHEMA_VERSION,
        'stops': stops_out,
    }


def main() -> int:
    doc = extract()
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(doc, ensure_ascii=False, separators=(',', ':'), sort_keys=True) + '\n'
    OUTPUT_PATH.write_bytes(payload.encode('utf-8'))
    digest = sha256_file(OUTPUT_PATH)
    size_bytes = OUTPUT_PATH.stat().st_size
    stats = doc['meta']['stats']
    print(
        f'Wrote {OUTPUT_PATH} ({size_bytes} bytes, sha256={digest}) '
        f'lines={stats["lines"]} routes={stats["routes"]} stops={stats["stops"]} gaps={stats["gaps"]}'
    )
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
