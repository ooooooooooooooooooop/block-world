"""Compile GBA height estimates into one source-bound, city-wide catalog.

Uses the project's existing OSM geometry and GIS runtime. Source chunks, raw
claims, terrain and navigation are read-only. Default writes the audit only;
--apply also publishes the catalog consumed by every streamed building.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
import statistics
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / '.python-deps'), str(ROOT / 'scripts')]
from shapely.geometry import shape
from shapely.ops import transform, unary_union
from prepare_data import collect_building_sources, to_world

POLICY = {'minFootprintIoU': .95, 'minHeightMeters': 2.5, 'maxRelativeStdDev': .35}
ESTIMATE_METHOD = 'external-height-estimate'


def sha_file(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def project_mercator(x, y, z=None):
    lon = math.degrees(x / 6378137.0)
    lat = math.degrees(2 * math.atan(math.exp(y / 6378137.0)) - math.pi / 2)
    return to_world(lon, lat)


def footprint_iou(a, b):
    if not a.is_valid or not b.is_valid or a.is_empty or b.is_empty:
        return 0.0
    overlap = a.intersection(b).area
    return overlap / (a.area + b.area - overlap) if overlap else 0.0


def estimate_rejection(row, estimate, iou, structured=False):
    if iou < POLICY['minFootprintIoU']:
        return 'footprint-changed-or-wrong-identity'
    if row['heightSource'] != 'default-estimate':
        return 'retain-existing-height-or-level-claim'
    tags = row['assetSource']['tags']
    if structured or tags.get('building:part') or tags.get('building') in {'roof', 'carport'}:
        return 'retain-part-volume-or-shelter-dimensions'
    height, variance = (estimate or {}).get('height'), (estimate or {}).get('var')
    if (not isinstance(height, (float, int)) or isinstance(height, bool) or
            not math.isfinite(height) or height < POLICY['minHeightMeters']):
        return 'missing-or-sub-storey-estimate'
    if (not isinstance(variance, (float, int)) or isinstance(variance, bool) or
            not math.isfinite(variance) or variance < 0):
        return 'missing-or-invalid-variance'
    if math.sqrt(variance) / height > POLICY['maxRelativeStdDev']:
        return 'high-relative-prediction-variance'
    return None


def iter_osm_footprints(path):
    # Official GBA exporter writes a complete Feature on each line. A different
    # format must be adapted explicitly, rather than silently publishing zero.
    count = 0
    with path.open(encoding='utf-8') as stream:
        for line in stream:
            if not line.lstrip().startswith('{ "type": "Feature",'):
                continue
            feature = json.loads(line.rstrip().rstrip(','))
            if feature['properties'].get('source') == 'osm':
                count += 1
                yield feature
    if not count:
        raise ValueError('No OSM features in the official GBA line-export format')


def read_height_subset(path, wanted):
    # The official height file is a flat JSON object, potentially hundreds of MB.
    # Parse complete bounded values; never load the multi-million-entry object.
    pattern = re.compile(rb'"(osm[^"\\]+)"\s*:\s*(\{[^{}]{1,256}\})')
    result, seen, tail = {}, set(), b''
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(8 << 20), b''):
            block = tail + block
            for match in pattern.finditer(block):
                key = match[1].decode('utf-8')
                seen.add(key)
                if key in wanted:
                    value = json.loads(match[2])
                    if key in result and result[key] != value:
                        raise ValueError(f'Conflicting duplicate GBA height key {key}')
                    result[key] = value
            tail = block[-1024:]
    if not seen:
        raise ValueError('No OSM height records in GBA source')
    return result, len(seen)


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.height-import-tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':'),
                                    allow_nan=False) + '\n', encoding='utf-8')
    temporary.replace(path)


def compile_catalog(manifest, raw_path, chunk_dir):
    if (manifest.get('provider') != 'GlobalBuildingAtlas' or
            manifest.get('coordinateReferenceSystem') != 'EPSG:3857' or
            manifest.get('units') != 'metres' or manifest.get('license') != 'CC-BY-NC-4.0'):
        raise ValueError('Unsupported GBA source manifest, units, CRS or license')
    for field in ('footprints', 'heights'):
        source = manifest[field]
        path = ROOT / source['path']
        if path.stat().st_size != source['bytes'] or sha_file(path) != source['sha256']:
            raise ValueError(f'{field} source hash/size differs from the pinned official file')
    raw = json.loads(raw_path.read_bytes())
    source_rows, rejected_geometry = collect_building_sources(raw)
    sources, geometries, by_id = {}, defaultdict(list), defaultdict(list)
    for row in source_rows:
        key = row['assetSource']['key']
        sources[key] = row
        geometries[key].append(row['geometry'])
    geometries = {k: unary_union(v) for k, v in geometries.items()}
    for key, row in sources.items():
        by_id[str(row['id'])].append(key)

    instances, chunks, structured = Counter(), defaultdict(set), set()
    manifest_path = chunk_dir.parent / 'world-manifest.json'
    if manifest_path.exists():
        active_chunks = json.loads(manifest_path.read_text(encoding='utf-8'))['chunks']
        if any(not re.fullmatch(r'-?\d+_-?\d+', key) or url != f'data/chunks/{key}.json' for key, url in active_chunks.items()):
            raise ValueError('Invalid active manifest chunk path')
        chunk_paths = [chunk_dir / f'{key}.json' for key in sorted(active_chunks)]
    else:
        chunk_paths = sorted(chunk_dir.glob('*.json'))
    for path in chunk_paths:
        for building in json.loads(path.read_bytes()).get('buildings', []):
            key = building['assetSource']['key']
            if key not in sources:
                raise ValueError(f'Current building has no source geometry: {key}')
            instances[key] += 1
            chunks[key].add(path.stem)
            if building.get('structure'):
                structured.add(key)

    matches, ambiguities, feature_count = {}, set(), 0
    for feature in iter_osm_footprints(ROOT / manifest['footprints']['path']):
        feature_count += 1
        props = feature['properties']
        keys = [k for k in by_id.get(str(props['id']), []) if k in instances]
        if not keys:
            continue
        external = transform(project_mercator, shape(feature['geometry']))
        scored = [(key, footprint_iou(geometries[key], external)) for key in keys]
        if sum(iou >= POLICY['minFootprintIoU'] for _, iou in scored) > 1:
            ambiguities.update(key for key, _ in scored)
        for key, iou in scored:
            if key not in matches or iou > matches[key]['iou']:
                matches[key] = {'recordId': props['source'] + str(props['id']) + props['region'], 'iou': iou}
    heights, tile_height_count = read_height_subset(
        ROOT / manifest['heights']['path'], {v['recordId'] for v in matches.values()})

    entries, reasons, comparisons, rows = {}, Counter(), defaultdict(list), []
    for key, match in sorted(matches.items()):
        source = sources[key]
        estimate = heights.get(match['recordId'])
        reason = ('ambiguous-source-identity' if key in ambiguities else
                  estimate_rejection(source, estimate, match['iou'], key in structured))
        geometry = geometries[key]
        row = {'sourceKey': key, 'recordId': match['recordId'], 'name': source['name'],
               'footprintIoU': round(match['iou'], 8), 'originalHeightMeters': source['height'],
               'originalMethod': source['heightSource'], 'estimate': estimate,
               'decision': reason or ESTIMATE_METHOD, 'chunks': sorted(chunks[key]),
               'center': list(geometry.centroid.coords[0])}
        rows.append(row)
        # Compare fallback approaches using source claims, keeping the reference
        # meaning explicit. Prediction variance is not an accuracy guarantee.
        if (match['iou'] >= POLICY['minFootprintIoU'] and estimate and
                not estimate_rejection({**source, 'heightSource': 'default-estimate'}, estimate, match['iou'])):
            if source['heightSource'] in {'height-tag', 'levels-estimate'}:
                comparisons[source['heightSource']].append(
                    (abs(source['height'] - estimate['height']), abs(source['height'] - 6)))
        if reason:
            reasons[reason] += 1
            continue
        entries[key] = {'heightMeters': estimate['height'], 'varianceMeters2': estimate['var'],
                        'footprintIoU': round(match['iou'], 8), 'recordId': match['recordId'],
                        'sourceFootprintSha256': hashlib.sha256(geometry.wkb).hexdigest()}

    source_hash = sha_file(raw_path)
    catalog = {'schemaVersion': 1, 'units': 'metres', 'method': ESTIMATE_METHOD,
               'sourceSha256': source_hash, 'provider': manifest['provider'],
               'release': manifest['release'], 'tile': manifest['tile'], 'license': manifest['license'],
               'licenseURL': manifest['licenseURL'], 'attribution': manifest['attribution'],
               'paper': manifest['paper'], 'sourceFiles': {k: manifest[k] for k in ('footprints', 'heights')},
               'policy': POLICY, 'independentMeasurement': False, 'reviewRequired': True,
               'uncertaintyMeaning': 'GBA test-time augmentation prediction variance; not surveyed error or calibrated confidence.',
               'entries': entries}
    summary = {'sourceSha256': source_hash, 'currentSourceEntities': len(instances),
               'matchedSourceEntities': len(matches), 'identityAmbiguities': sorted(ambiguities),
               'tileOsmFootprints': feature_count, 'tileOsmHeightRecords': tile_height_count,
               'matchedHeightRecords': len(heights), 'rejectedSourceGeometry': rejected_geometry,
               'adoptedSourceEntities': len(entries), 'affectedInstances': sum(instances[k] for k in entries),
               'affectedChunks': len(set().union(*(chunks[k] for k in entries))) if entries else 0,
               'crossChunkSourceEntities': sum(len(chunks[k]) > 1 for k in entries),
               'remainingDefaultSourceEntities': sum(sources[k]['heightSource'] == 'default-estimate' and k not in entries for k in instances),
               'rejections': dict(reasons), 'referenceMeaning': 'OSM claims and floor estimates; not independent field measurements',
               'fallbackComparisons': {kind: {'n': len(values), 'gbaMedianAbsDifference': statistics.median(a for a, _ in values),
                   'default6MedianAbsDifference': statistics.median(b for _, b in values),
                   'gbaCloser': sum(a < b for a, b in values), 'default6Closer': sum(a > b for a, b in values)}
                   for kind, values in comparisons.items()}, 'rows': rows}
    return catalog, summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-manifest', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--data-dir', type=Path, default=ROOT / 'data',
                        help='current or staged generated city data directory')
    parser.add_argument('--catalog', type=Path,
                        help='defaults to building-height-evidence.json in --data-dir')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    catalog, audit = compile_catalog(json.loads(args.source_manifest.read_bytes()),
                                     ROOT / 'data/raw/changsha-world.osm.json', args.data_dir / 'chunks')
    if not catalog['entries']:
        raise ValueError('No qualifying heights; refusing an empty catalog')
    args.output.mkdir(parents=True, exist_ok=True)
    save_json(args.output / 'import-audit.json', audit)
    save_json(args.output / 'building-height-evidence.json', catalog)
    if args.apply:
        save_json(args.catalog or args.data_dir / 'building-height-evidence.json', catalog)
    print(json.dumps({k: v for k, v in audit.items() if k != 'rows'}, ensure_ascii=True))


if __name__ == '__main__':
    main()
