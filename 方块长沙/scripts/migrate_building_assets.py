"""Enrich existing Changsha chunks without regenerating terrain, routes or heights.

Default is a read-only check. --apply writes a zip backup and an audited receipt.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
from shapely.geometry import Polygon, shape
from shapely.ops import transform
from building_assets import ASSET_FIELDS, asset_source, footprint_payload, shared_datum, sample_grid_ground
from prepare_data import way_polygon, relation_polygon, world_transform, extract_polygons


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def legacy_bytes(chunk):
    copy = {**chunk, 'buildings': [{k: v for k, v in b.items() if k not in ASSET_FIELDS}
                                  for b in chunk.get('buildings', [])]}
    return encoded(copy)


def atomic_write(path, data):
    temporary = path.with_name(path.name + '.asset-tmp')
    temporary.write_bytes(data)
    temporary.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--output', default='build/reports/city-production')
    args = parser.parse_args()
    output = (ROOT / args.output).resolve()
    if ROOT not in output.parents:
        raise ValueError('Audit output must be inside the project')
    raw_path = ROOT / 'data/raw/changsha-world.osm.json'
    raw_bytes = raw_path.read_bytes()
    raw = json.loads(raw_bytes)
    source = {(kind, str(row['id'])): row for kind, field in [('way', 'ways'), ('relation', 'relations')]
              for row in raw[field] if row.get('tags', {}).get('building')}
    chunks, index, before, legacy = {}, defaultdict(list), {}, {}
    terrain_paths = {}
    for path in sorted((ROOT / 'data/chunks').glob('*.json')):
        contents = path.read_bytes()
        chunk = json.loads(contents)
        terrain_paths[chunk['key']] = path
        if not chunk.get('buildings'):
            continue
        chunks[path] = chunk
        before[path] = contents
        legacy[path] = digest(legacy_bytes(chunk))
        for b in chunk['buildings']:
            p = b.get('heightProvenance', {})
            key = (p.get('sourceType'), str(p.get('sourceId', b['id'])))
            if key not in source:
                raise ValueError(f'Unresolved source {key} in {path.name}; nothing written')
            index[key].append((path, b))
    terrain_cache = {}

    def terrain_at(ix, iz):
        key = f'{ix}_{iz}'
        if key not in terrain_cache:
            path = terrain_paths.get(key)
            if path is None:
                return None
            terrain_cache[key] = chunks[path]['terrain'] if path in chunks else json.loads(path.read_bytes())['terrain']
        return terrain_cache[key]

    def height_at_grid(ix, iz, gx, gz):
        terrain = terrain_at(ix, iz)
        if terrain is None:
            return None
        return terrain['heights'][gz * terrain['resolution'] + gx]

    ground = lambda x, z: sample_grid_ground(x, z, 1024,
        lambda ix, iz: terrain_at(ix, iz)['resolution'] if terrain_at(ix, iz) else None, height_at_grid)
    ways = {int(row['id']): row for row in raw['ways']}
    boundary = shape(raw['boundary'])
    cross_entities, cross_instances, types = 0, 0, Counter()
    for key, instances in index.items():
        row = source[key]
        metadata = asset_source(row['tags'], *key)
        types[row['tags']['building']] += len(instances)
        cross = len({path for path, _ in instances}) > 1
        if cross:
            geometry = way_polygon(row) if key[0] == 'way' else relation_polygon(row, ways)
            if geometry is None:
                raise ValueError(f'Cannot resolve cross-chunk footprint {key}; nothing written')
            canonical = [transform(world_transform, p) for p in extract_polygons(geometry.intersection(boundary))]
            cross_entities += 1
        for _, b in instances:
            # This legacy metadata migration must not overwrite a production
            # building reference with the already graded shoreline terrain.
            source_datum = b.get('baseDatum')
            if not source_datum or source_datum.get('reference') != 'ungraded-source-DEM; estimate, not survey':
                source_datum = None
            for field in ASSET_FIELDS:
                b.pop(field, None)
            b['assetSource'] = metadata
            if source_datum is not None:
                b['baseDatum'] = source_datum
            if cross:
                clipped = Polygon(b['polygon'], b.get('holes', []))
                if not clipped.is_valid:
                    clipped = clipped.buffer(0)
                chosen = max(canonical, key=lambda p: p.intersection(clipped).area)
                b['sourceFootprint'] = footprint_payload(chosen)
                if source_datum is None:
                    b['baseDatum'] = shared_datum(chosen, ground)
                cross_instances += 1
    planned = {path: encoded(chunk) for path, chunk in chunks.items()}
    changed = [path for path in chunks if planned[path] != before[path]]
    for path, chunk in chunks.items():
        if digest(legacy_bytes(chunk)) != legacy[path]:
            raise AssertionError(f'Non-asset data changed: {path}')
    receipt = {'schemaVersion': 1, 'mode': 'apply' if args.apply else 'check',
               'sourceSha256': digest(raw_bytes), 'sourceBuildings': len(source),
               'instances': sum(len(v) for v in index.values()), 'sourceEntities': len(index),
               'chunksWithBuildings': len(chunks), 'changedFiles': len(changed),
               'sourceTypeInstances': dict(types), 'crossChunkEntities': cross_entities,
               'crossChunkInstances': cross_instances, 'legacyDataUnchanged': True,
               'beforeBytes': sum(map(len, before.values())), 'afterBytes': sum(map(len, planned.values())),
               'files': [{'path': p.relative_to(ROOT).as_posix(), 'before': digest(before[p]),
                          'after': digest(planned[p]), 'legacy': legacy[p]} for p in changed]}
    if args.apply:
        output.mkdir(parents=True, exist_ok=True)
        backup = output / 'chunks-before.zip'
        if changed and backup.exists():
            raise FileExistsError('Retain the original migration backup; use a different audit directory for another migration')
        if changed:
            with ZipFile(backup, 'w', ZIP_DEFLATED) as z:
                for path in changed:
                    z.writestr(path.relative_to(ROOT).as_posix(), before[path])
            receipt['backupSha256'] = digest(backup.read_bytes())
        written = []
        try:
            for path in changed:
                atomic_write(path, planned[path]); written.append(path)
            for path in chunks:
                actual = path.read_bytes()
                if actual != planned[path] or digest(legacy_bytes(json.loads(actual))) != legacy[path]:
                    raise AssertionError(f'Post-write mismatch: {path}')
            if digest(raw_path.read_bytes()) != receipt['sourceSha256']:
                raise AssertionError('Raw source changed during migration')
        except Exception:
            for path in written:
                atomic_write(path, before[path])
            raise
        report = {k: v for k, v in receipt.items() if k not in {'files', 'mode', 'backupSha256'}}
        report.update({'source': 'OpenStreetMap source claims; no independent measurement',
                       'assetSchemaVersion': 1, 'units': 'metres',
                       'scope': 'existing map asset metadata, not complete real-scene appearance'})
        atomic_write(ROOT / 'data/building-assets.json', encoded(report))
        atomic_write(output / ('migration.json' if changed else 'migration-recheck.json'), encoded(receipt))
    else:
        output.mkdir(parents=True, exist_ok=True)
        atomic_write(output / 'migration-plan.json', encoded(receipt))
    print(json.dumps({k: v for k, v in receipt.items() if k not in {'files', 'sourceTypeInstances'}}, ensure_ascii=True))


if __name__ == '__main__':
    main()
