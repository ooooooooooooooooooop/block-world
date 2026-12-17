"""Derive a reproducible urban production envelope from official GHSL geometry."""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
from shapely.geometry import Point, Polygon, mapping, shape
from shapely.ops import transform, unary_union


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def mercator_to_geo(x, y):
    return x / 6378137 * 180 / math.pi, math.degrees(2 * math.atan(math.exp(y / 6378137)) - math.pi / 2)


def fill_enclosed_spaces(geometry):
    polygons = list(geometry.geoms) if geometry.geom_type == 'MultiPolygon' else [geometry]
    return unary_union([Polygon(p.exterior) for p in polygons])


def extend_connected_urban_areas(seed, raw, max_gap_metres):
    from prepare_data import way_polygon, relation_polygon, world_transform, to_geo
    ways = {int(row['id']): row for row in raw['ways']}
    uses = {'residential', 'commercial', 'retail', 'industrial', 'institutional', 'education'}
    areas = []
    for kind, rows in (('way', raw['ways']), ('relation', raw['relations'])):
        for row in rows:
            tags = row['tags']
            if not (tags.get('landuse') in uses or tags.get('leisure') == 'park' or tags.get('amenity') in {'university', 'college', 'school'}):
                continue
            geom = way_polygon(row) if kind == 'way' else relation_polygon(row, ways)
            if geom is not None and not geom.is_empty:
                areas.append(transform(world_transform, geom))
    seed_world = transform(world_transform, seed)
    # This explicit game-envelope tolerance spans ordinary unmapped street gaps.
    # It creates no navigation edge; source OSM node topology remains unchanged.
    radius = max_gap_metres / 2
    merged = unary_union([seed_world, *areas]).buffer(radius).buffer(-radius)
    parts = list(merged.geoms) if merged.geom_type == 'MultiPolygon' else [merged]
    connected = [p for p in parts if p.covers(seed_world.representative_point())]
    if len(connected) != 1:
        raise ValueError('Unable to identify the connected core urban component')
    return transform(to_geo, fill_enclosed_spaces(connected[0])), len(areas)


def include_verified_scenic_routes(urban, raw, config, allowed):
    """Preserve evidenced native node intervals; never infer adjacency from proximity."""
    from prepare_data import world_transform, to_geo, is_walkable
    from shapely.geometry import LineString
    ways = {'way/'+str(w['id']): w for w in raw['ways']}
    base = urban
    envelopes, audit = [], []
    for feature in config['features']:
        path = (ROOT / feature['evidenceFile']).resolve()
        if ROOT not in path.parents or digest(path) != feature['evidenceSha256']:
            raise ValueError('Scenic scope evidence differs from the recorded input')
        evidence = read(path)
        width = feature['corridorMetres']
        if not 0 < width <= 30 or not feature['objectId'] or not feature['source']:
            raise ValueError('Invalid evidenced scenic corridor')
        for route in feature['routes']:
            proof = evidence[route['route']]
            approved_ways = proof.get('sourceWayIds', [proof.get('sourceWayId')])
            if route['sourceKey'] not in ['way/'+str(i) for i in approved_ways] or not set(route['nodeIds']).issubset(proof['sourceNodeIds']):
                raise ValueError('Scenic interval exceeds its recorded route evidence')
            way = ways.get(route['sourceKey'])
            if not way or not is_walkable(way['tags']):
                raise ValueError('Scenic route needs a public source way')
            ids = [n[0] for n in way['nodes']]; wanted = route['nodeIds']
            if len(wanted) < 2 or len(set(wanted)) != len(wanted):
                raise ValueError('Invalid scenic source interval')
            first = ids.index(wanted[0]) if wanted[0] in ids else -1
            if first < 0 or ids[first:first+len(wanted)] != wanted:
                raise ValueError('Scenic interval is not contiguous in its source')
            line = LineString([(n[1],n[2]) for n in way['nodes'][first:first+len(wanted)]])
            if not allowed.covers(line):
                raise ValueError('Scenic route enters an excluded administrative area')
            world = transform(world_transform, line)
            envelopes.append(world.buffer(width))
            audit.append({'objectId':feature['objectId'],'sourceKey':route['sourceKey'],
                          'nodeIds':wanted,'route':route['route'],'metres':world.length})
    extended = unary_union([base,transform(to_geo,unary_union(envelopes))]).intersection(allowed)
    if extended.geom_type != 'Polygon' or not extended.is_valid:
        raise ValueError('Verified scenic routes must connect to the urban envelope')
    return extended, audit


def load_boundary(path):
    doc = read(path)
    if doc.get('type') != 'FeatureCollection' or len(doc['features']) != 1:
        raise ValueError('Urban production boundary must contain one versioned feature')
    geometry = shape(doc['features'][0]['geometry'])
    if geometry.is_empty or not geometry.is_valid or geometry.geom_type not in {'Polygon', 'MultiPolygon'}:
        raise ValueError('Invalid urban production polygon')
    if not (100 < geometry.bounds[0] < geometry.bounds[2] < 120 and 20 < geometry.bounds[1] < geometry.bounds[3] < 35):
        raise ValueError('Urban boundary must use WGS84 longitude/latitude')
    return doc, geometry


def build_boundary(data_dir=ROOT / 'data', output_path=None):
    config = read(data_dir / 'urban-scope-source.json')
    raw_path = ROOT / config['rawFile']
    if digest(raw_path) != config['sha256'] or raw_path.stat().st_size != config['bytes']:
        raise ValueError('GHSL source bytes differ from the recorded input')
    raw = read(raw_path)
    if not raw.get('crs', {}).get('properties', {}).get('name', '').endswith('3857'):
        raise ValueError('Unexpected GHSL input CRS')
    features = [f for f in raw['features'] if f['properties'].get('gridcode') == config['featureId']]
    if len(features) != 1 or features[0]['properties']['UC_NM_MN'] != config['featureName']:
        raise ValueError('GHSL urban entity identity mismatch')
    original = transform(mercator_to_geo, shape(features[0]['geometry']))
    scope = read(data_dir / 'poi-curation.json')['deliveryScope']
    admin_path = data_dir / 'district-boundaries.geojson'
    admin = read(admin_path)
    counties = unary_union([shape(f['geometry']) for f in admin['features']
                            if f['properties']['name'] in scope['excludedAdministrativeAreas']])
    allowed = unary_union([shape(f['geometry']) for f in admin['features']
                           if f['properties']['name'] not in scope['excludedAdministrativeAreas']])
    osm_path = data_dir / 'raw/changsha-world.osm.json'
    if digest(osm_path) != config['urbanAugmentation']['osmSourceSha256']:
        raise ValueError('OSM urban-area source differs from the recorded input')
    extended, area_count = extend_connected_urban_areas(fill_enclosed_spaces(original), read(osm_path),
                                                      config['urbanAugmentation']['maximumGapMetres'])
    urban = extended.intersection(allowed)
    scenic_path = data_dir / 'scenic-scope.json'
    scenic = read(scenic_path)
    urban, scenic_audit = include_verified_scenic_routes(urban, read(osm_path), scenic, allowed)
    if urban.is_empty or not urban.is_valid or urban.geom_type != 'Polygon' or urban.intersection(counties).area > 1e-12:
        raise ValueError('Urban envelope must be continuous and exclude county interiors')
    for name in scope['corePlaces']:
        locations = [p['position'] for p in read(data_dir / 'pois.json')['records']
                     if p['name'] == name and p.get('position')]
        if not locations or not all(urban.covers(Point(p['lon'], p['lat'])) for p in locations):
            raise ValueError(f'Urban envelope misses core place: {name}')
    def metres(lon, lat):
        return math.radians(lon - 113) * 6371008.8 * math.cos(math.radians(28.2)), -math.radians(lat - 28.2) * 6371008.8
    doc = {'type': 'FeatureCollection', 'schemaVersion': 1,
           'source': {**config, 'districtBoundarySha256': digest(admin_path), 'osmUrbanAreaInputs': area_count, 'scenicScopeSha256': digest(scenic_path), 'scenicRoutes': scenic_audit},
           'features': [{'type': 'Feature', 'properties': {'id': scope['id'], 'version': scenic['version'],
               'purpose': 'urban-game-production-envelope', 'areaKm2': round(transform(metres, urban).area / 1e6, 3),
               'continuous': True, 'corePlacesChecked': scope['corePlaces'],
               'excludedAdministrativeAreas': scope['excludedAdministrativeAreas']}, 'geometry': mapping(urban)}]}
    path = Path(output_path) if output_path else data_dir / 'urban-boundary.geojson'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return doc


def apply_urban_scope(records, document, geometry, boundary_sha):
    for p in records:
        current = p['productionScope']
        if current['status'] == 'excluded-county':
            continue
        position = p.get('position')
        inside = bool(position and geometry.covers(Point(position['lon'], position['lat'])))
        current.update(status='included-urban' if inside else 'excluded-remote' if position else 'scope-review',
                       reason='具名对象位置位于版本化城区轮廓' if inside else '具名对象位置在当前主城轮廓外' if position else '缺少来源点位，暂不进入活动制作/游览队列',
                       boundaryFile='data/urban-boundary.geojson', boundarySha256=boundary_sha,
                       method='representative-point-in-versioned-envelope')
        if not inside:
            p['catalogReview']['productionStatus'] = 'outside-current-release' if position else 'scope-review'
    index = {p['id']: p for p in records}
    for p in records:
        if p['catalogReview']['role'] not in {'site-group', 'editorial-group'}:
            continue
        children = [index[i] for i in {*p.get('childIds', []), *p.get('relatedPoiIds', [])}]
        if children and all(c['productionScope']['status'] == 'included-urban' for c in children):
            p['productionScope'].update(status='included-components', reason='按全部已纳入城区的组成地点游览', method='source-linked-components')
            p['catalogReview']['productionStatus'] = 'component-set-awaiting-fidelity-production'


if __name__ == '__main__':
    result = build_boundary()
    print(json.dumps(result['features'][0]['properties'], ensure_ascii=False))
