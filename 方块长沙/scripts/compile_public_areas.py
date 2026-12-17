"""Compile source-backed, ground-level OSM pedestrian polygons into chunks.

The native perimeter graph remains unchanged. Elevated/covered/invalid areas
are deliberately withheld until their own floor and connections are resolved.
"""
from pathlib import Path
import argparse
import hashlib
import json
import math
import sys
from functools import lru_cache

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / '.python-deps'), str(ROOT / 'scripts')]
from shapely import set_precision
from shapely.geometry import Polygon, box, shape
from shapely.ops import transform as transform_geom, unary_union
from prepare_data import extract_polygons, is_walkable, polygon_payload, world_transform


def compile_areas(raw, scope, manifest, source_sha, boundary_sha, water_for_chunk=lambda key: ()):
    if not isinstance(manifest.get('chunkSize'), (int, float)) or manifest['chunkSize'] <= 0:
        raise ValueError('Invalid public area chunk size')
    size = manifest['chunkSize']
    boundary = transform_geom(world_transform, shape(scope['features'][0]['geometry']))
    chunks = {}
    sources = set()
    deferred = []
    water_removed = 0.0
    for way in raw['ways']:
        tags = way.get('tags', {})
        if tags.get('area') != 'yes' or tags.get('highway') not in {'pedestrian', 'footway'}:
            continue
        if not is_walkable(tags):
            continue
        if tags.get('access') == 'customers' and tags.get('foot') not in {'yes', 'designated', 'permissive'}:
            continue
        nodes = way.get('nodes', [])
        coords = [(n[1], n[2]) for n in nodes]
        if len(coords) < 4 or coords[0] != coords[-1]:
            deferred.append({'sourceKey': 'way/' + str(way['id']), 'reason': 'unclosed-source-area'})
            continue
        poly = Polygon(coords)
        if not poly.is_valid or poly.is_empty:
            deferred.append({'sourceKey': 'way/' + str(way['id']), 'reason': 'invalid-source-area'})
            continue
        elevated = (tags.get('bridge') not in (None, '', 'no') or tags.get('tunnel') not in (None, '', 'no')
                    or tags.get('layer', '0') not in ('0', 0) or tags.get('level', '0') not in ('0', 0)
                    or tags.get('indoor') not in (None, '', 'no')
                    or tags.get('location') in {'underground', 'underwater'})
        world = transform_geom(world_transform, poly).intersection(boundary)
        if world.is_empty:
            continue
        if elevated:
            deferred.append({'sourceKey': 'way/' + str(way['id']), 'reason': 'separate-level-needs-physical-section'})
            continue
        x0, z0, x1, z1 = world.bounds
        source_key = 'way/' + str(way['id'])
        for iz in range(math.floor(z0 / size), math.floor(z1 / size) + 1):
            for ix in range(math.floor(x0 / size), math.floor(x1 / size) + 1):
                key = f'{ix}_{iz}'
                if key not in manifest['chunks']:
                    continue
                clipped = set_precision(world.intersection(box(ix*size, iz*size, (ix+1)*size, (iz+1)*size)), .01)
                # A ground polygon alone is not evidence of a bridge over water.
                water = water_for_chunk(key)
                if water and not clipped.is_empty:
                    before = clipped.area
                    # The saved rings use centimetre coordinates. A two-step
                    # serialization margin prevents a clipped land edge from
                    # rounding back into the separately serialized water mask.
                    clipped = set_precision(clipped.difference(unary_union(water).buffer(.02, join_style=2)), .01)
                    water_removed += before-clipped.area
                for part in extract_polygons(clipped):
                    if part.area < .01:
                        continue
                    payload = polygon_payload(part)
                    if not Polygon(payload['polygon'], payload.get('holes', [])).is_valid:
                        raise ValueError('Invalid serialized pedestrian area: ' + source_key)
                    chunks.setdefault(key, []).append({'sourceKey': source_key, 'id': str(way['id']),
                        'kind': tags['highway'], 'name': tags.get('name'), 'surface': tags.get('surface'), **payload})
                    sources.add(str(way['id']))
    for areas in chunks.values():
        areas.sort(key=lambda a:(a['sourceKey'], a['polygon']))
    return {'schemaVersion': 1, 'sourceSha256': source_sha, 'boundarySha256': boundary_sha,
            'waterCatalogSha256': manifest.get('waterBodies', {}).get('catalogSha256'), 'waterMarginMetres': .02, 'waterRemovedSquareMetres': round(water_removed, 4),
            'basis': 'OSM area=yes pedestrian/footway polygons at ground level; pavement material is estimated when untagged',
            'graph': 'Original native perimeter graph retained; no unverified interior shortcuts',
            'areaIds': sorted(sources), 'chunks': dict(sorted(chunks.items())), 'deferred': deferred}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', default='data')
    parser.add_argument('--output', help='catalog output; default is public-areas.json in data-dir')
    args = parser.parse_args()
    data = (ROOT / args.data_dir).resolve()
    if ROOT not in data.parents:
        raise ValueError('Data directory must be inside the game workspace')
    raw_path = ROOT / 'data/raw/changsha-world.osm.json'
    boundary_path = data / 'urban-boundary.geojson'
    digest = lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
    raw = json.loads(raw_path.read_text(encoding='utf-8'))
    scope = json.loads(boundary_path.read_text(encoding='utf-8'))
    manifest = json.loads((data / 'world-manifest.json').read_text(encoding='utf-8'))
    source_sha, boundary_sha = digest(raw_path), digest(boundary_path)
    if manifest['productionScope']['boundarySha256'] != boundary_sha:
        raise ValueError('Public area boundary differs from the active world')
    assets = json.loads((data / 'building-assets.json').read_text(encoding='utf-8'))
    if assets['sourceSha256'] != source_sha:
        raise ValueError('Public area source differs from the active world')
    @lru_cache(maxsize=None)
    def water_for_chunk(key):
        chunk = json.loads((data / 'chunks' / (key + '.json')).read_text(encoding='utf-8'))
        return tuple(Polygon(w['polygon'], w.get('holes', [])) for w in chunk.get('water', []))
    result = compile_areas(raw, scope, manifest, source_sha, boundary_sha, water_for_chunk)
    output = (ROOT / args.output).resolve() if args.output else data / 'public-areas.json'
    if ROOT not in output.parents:
        raise ValueError('Catalog output must be inside the game workspace')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(json.dumps({'sources': len(result['areaIds']), 'chunks': len(result['chunks']),
                      'parts': sum(map(len, result['chunks'].values())), 'deferred': len(result['deferred'])}))


if __name__ == '__main__':
    main()
