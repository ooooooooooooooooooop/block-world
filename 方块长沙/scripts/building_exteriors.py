"""Source-wide surface masks; rendering ownership never changes source solids."""
from __future__ import annotations
from copy import deepcopy
from pathlib import Path
import argparse
import hashlib
import json
import math
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
from shapely.geometry import Polygon, LineString, Point
from shapely.strtree import STRtree
if __package__:
    from .building_assets import SOURCE_COORDINATE_DECIMALS
else:
    from building_assets import SOURCE_COORDINATE_DECIMALS

FIELDS = ('id', 'name', 'height', 'heightSource', 'heightProvenance', 'assetSource', 'baseDatum')
sha = lambda value: hashlib.sha256(value).hexdigest()
read = lambda path: json.loads(Path(path).read_text(encoding='utf8'))


def _polygons(geometry):
    if geometry.is_empty:
        return []
    if isinstance(geometry, Polygon):
        return [geometry] if geometry.area > 1e-7 else []
    return [p for child in getattr(geometry, 'geoms', []) for p in _polygons(child)]


def _lines(geometry):
    if geometry.is_empty:
        return []
    if isinstance(geometry, LineString):
        return [geometry] if geometry.length > 1e-7 else []
    return [p for child in getattr(geometry, 'geoms', []) for p in _lines(child)]


def _footprint(geometry, source_boundary_cover=None):
    value = {'polygon': [list(p) for p in geometry.exterior.coords]}
    if geometry.interiors:
        value['holes'] = [[list(p) for p in ring.coords] for ring in geometry.interiors]
    if source_boundary_cover is not None:
        value['sourceBoundaryEdges'] = [[ring_index, i]
            for ring_index, ring in enumerate([geometry.exterior, *geometry.interiors])
            for i, (a, b) in enumerate(zip(ring.coords, list(ring.coords)[1:]))
            if LineString([a, b]).difference(source_boundary_cover).length < 1e-7]
    return value


def _wall_masks(source, peer):
    result = []
    for ring_index, ring in enumerate([source.exterior, *source.interiors]):
        points = list(ring.coords)
        area = sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(points, points[1:]))
        sign = (1 if area > 0 else -1) * (-1 if ring_index else 1)
        for a, b in zip(points, points[1:]):
            dx, dz = b[0]-a[0], b[1]-a[1]
            length = math.hypot(dx, dz)
            if length < 1e-7:
                continue
            nx, nz = sign*dz/length, -sign*dx/length
            for segment in _lines(LineString([a, b]).intersection(peer)):
                distances = [((x-a[0])*dx+(z-a[1])*dz)/length for x, z in segment.coords]
                low, high = max(0, min(distances)), min(length, max(distances))
                if high-low < 1e-7:
                    continue
                mid = (low+high)/2
                x, z = a[0]+dx*mid/length, a[1]+dz*mid/length
                outside = peer.contains(Point(x+nx*.0001, z+nz*.0001))
                inside = peer.contains(Point(x-nx*.0001, z-nz*.0001))
                if outside or inside:
                    result.append({'a': list(a), 'b': list(b), 'from': low, 'to': high,
                                   'kind': 'buried' if outside else 'coincident'})
    return result


def compile_exteriors(chunks, source_sha256):
    """Keep canonical peers independent of chunk load order and adopted height."""
    unique, rejected, structured = {}, [], set()
    for chunk in chunks:
        for b in chunk.get('buildings', []):
            key = b.get('assetSource', {}).get('key')
            if b.get('structure'):
                structured.add(key)
                continue
            foot = b.get('sourceFootprint', b)
            polygon = Polygon(foot['polygon'], foot.get('holes', []))
            if not polygon.is_valid or polygon.area < 1e-7:
                rejected.append({'sourceKey': key, 'reason': 'invalid-or-zero-area-source'})
                continue
            identity = (key, sha(polygon.normalize().wkb))
            polygon = polygon.normalize()
            record = {k: deepcopy(b[k]) for k in FIELDS if k in b}
            record.update(_footprint(polygon))
            record.setdefault('holes', [])
            if identity in unique:
                old = unique[identity]['source']
                if any(old.get(k) != record.get(k) for k in FIELDS):
                    raise ValueError('Cross-chunk source parameters differ: ' + str(key))
            else:
                unique[identity] = {'source': record, 'geometry': polygon, 'neighbours': []}
    rows = [unique[key] for key in sorted(unique)]
    polygons = [r['geometry'] for r in rows]
    tree = STRtree(polygons)
    counts = {'sourceComponents': len(rows), 'pairs': 0, 'overlappingPairs': 0, 'wallMasks': 0}
    boundary_covers = {}
    for i, p in enumerate(polygons):
        for raw_j in tree.query(p, predicate='intersects'):
            j = int(raw_j)
            if j <= i:
                continue
            q = polygons[j]
            overlap = p.intersection(q)
            if overlap.area < 1e-7 and p.boundary.intersection(q.boundary).length < 1e-7:
                continue
            counts['pairs'] += 1
            counts['overlappingPairs'] += overlap.area > 1e-7
            cap_polygons = _polygons(overlap)
            for own, peer in ((i, j), (j, i)):
                if cap_polygons and own not in boundary_covers:
                    # Classification tolerance for double arithmetic only;
                    # this cover never modifies a source polygon or a mask.
                    boundary_covers[own] = polygons[own].boundary.buffer(1e-7)
                caps = [_footprint(poly, boundary_covers[own]) for poly in cap_polygons]
                walls = _wall_masks(polygons[own], polygons[peer])
                rows[own]['neighbours'].append({'peer': peer, 'walls': walls, 'caps': caps})
                counts['wallMasks'] += len(walls)
    used = [i for i, row in enumerate(rows) if row['neighbours']]
    remap = {old: new for new, old in enumerate(used)}
    records = []
    for i in used:
        row = rows[i]
        records.append({'source': row['source'], 'neighbours': [dict(n, peer=remap[n['peer']])
                         for n in sorted(row['neighbours'], key=lambda n: n['peer'])]})
    counts['plannedComponents'] = len(records)
    return {'schemaVersion': 1, 'units': 'metres', 'method': 'exposed-source-surfaces',
            'coordinateStepMeters': 10**-SOURCE_COORDINATE_DECIMALS,
            'sourceSha256': source_sha256, 'records': records, 'counts': counts,
            'excluded': {'structuredSourceKeys': sorted(structured), 'invalidSources': rejected},
            'basis': 'derived render masks; source identities and occupancy retained; no inferred parent relationship; current adopted heights resolved at runtime'}


def compile_world(data_dir, output_dir=None):
    data_dir = Path(data_dir)
    output = Path(output_dir) if output_dir else data_dir
    manifest = read(data_dir / 'world-manifest.json')
    chunks, identities = [], []
    for key, path in sorted(manifest['chunks'].items()):
        if path != f'data/chunks/{key}.json':
            raise ValueError('Unsafe active chunk path')
        raw = (data_dir / path.removeprefix('data/')).read_bytes()
        identities.append(f'{key}:{sha(raw)}\n')
        chunks.append(json.loads(raw))
    catalog = compile_exteriors(chunks, read(data_dir / 'building-assets.json')['sourceSha256'])
    catalog['chunksSha256'] = sha(''.join(identities).encode())
    raw = json.dumps(catalog, ensure_ascii=False, separators=(',', ':')).encode('utf8')
    output.mkdir(parents=True, exist_ok=True)
    (output / 'building-exteriors.json').write_bytes(raw)
    manifest['buildingExteriors'] = {'schemaVersion': 1, 'catalogFile': 'data/building-exteriors.json',
                                    'catalogSha256': sha(raw), 'chunksSha256': catalog['chunksSha256']}
    (output / 'world-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    return catalog


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', default='data')
    parser.add_argument('--output-dir')
    args = parser.parse_args()
    paths = [(ROOT / p).resolve() for p in (args.data_dir, args.output_dir) if p]
    if any(ROOT not in p.parents for p in paths):
        raise ValueError('Exterior production must stay in the project workspace')
    catalog = compile_world(paths[0], paths[1] if args.output_dir else None)
    print(json.dumps({'counts': catalog['counts'], 'excludedStructured': len(catalog['excluded']['structuredSourceKeys'])}))
