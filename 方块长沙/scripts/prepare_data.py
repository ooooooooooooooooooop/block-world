"""Project verified OSM and raw HGT DEM into Changsha's continuous world schema."""
from __future__ import annotations

import argparse
import gzip
import hashlib
from bisect import bisect_right
import json
import math
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
sys.path.insert(0, str(ROOT / 'scripts'))
from PIL import Image
import numpy as np
from shapely import prepare, set_precision
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely.ops import polygonize, transform as transform_geom, unary_union
from shapely.strtree import STRtree

from extract_region import main as extract_region
import fetch_world
from building_assets import asset_source, footprint_payload, shared_datum, sample_grid_ground, is_cross_chunk_asset, SOURCE_COORDINATE_DECIMALS
from building_volumes import compose_building_volumes
from building_exteriors import compile_world as compile_building_exteriors
from terrain_hgt import make_hgt_sampler, fetch_hgt_tiles, PROVIDER as TERRAIN_PROVIDER
from water_bodies import is_open_water, water_kind, mapped_envelope, unmapped_channel, exclude_open_water, prepare_water_bodies, body_claim, chunk_shores, chunk_water_joins, chunk_ground_cuts, channel_ground_cuts, BankedTerrain, bank_model, read_hydraulic_controls, validate_water_continuity, derive_bank_continuations
import ground_cover
from bridge_profiles import compile_bridge_profiles, resolved_height, profile_height
from clearance_audit import load_frozen_anchors, frozen_roadbands
from bridge_graph_joins import declared_deck_graph_joins
from bridge_deck_links import resolve_declared_deck_offsets
from terrain_grading import make_graded_ground, grading_may_affect
from environment_objects import write_catalog as write_environment_catalog

DATA = ROOT / 'data'
RAW = DATA / 'raw'
CHUNKS = DATA / 'chunks'
WORLD_RAW = RAW / 'changsha-world.osm.json'
BOUNDARY_RAW = RAW / 'changsha-boundary.osm.json'
TERRAIN_RECEIPT = RAW / 'terrain-source.json'
MANIFEST_OUT = DATA / 'world-manifest.json'
GRAPH_OUT = DATA / 'graph.json'
MAP_OUT = DATA / 'map.json'
REPORT_OUT = DATA / 'data-report.json'
POI_POS_OUT = DATA / 'poi-positions.json'

R = 6_371_008.8
ORIGIN_LON, ORIGIN_LAT = 113.0, 28.2
COS_LAT = math.cos(math.radians(ORIGIN_LAT))
CHUNK_SIZE = 1024
GRID = 17
BANK_GRID = 65
ROAD_PROFILES_PATH = ROOT / 'data/road-profiles.json'
ROAD_PROFILES = json.loads(ROAD_PROFILES_PATH.read_text(encoding='utf-8'))
TERRAIN_GRADING = json.loads((ROOT / 'data/terrain-grading.json').read_text(encoding='utf-8'))
ZOOM = 14
TILE_SIZE = 256
ATTRIBUTION = [
    {'name': 'OpenStreetMap contributors / Geofabrik', 'license': 'ODbL-1.0', 'url': 'https://www.openstreetmap.org/copyright'},
    {'name': 'Terrain Tiles / Mapzen (Tilezen joerd elevation sources)', 'license': 'per source attribution; see source link', 'url': 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md'},
    {'name': ground_cover.SOURCE['attribution'], 'license': 'CC-BY-4.0', 'url': ground_cover.SOURCE['documentation']},
]


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


def to_world(lon, lat):
    return ((math.radians(lon - ORIGIN_LON) * R * COS_LAT), (-math.radians(lat - ORIGIN_LAT) * R))


def to_geo(x, z):
    return (ORIGIN_LON + x / (R * COS_LAT) * 180 / math.pi, ORIGIN_LAT - z / R * 180 / math.pi)


def world_transform(lon, lat, z=None):
    x, depth = to_world(lon, lat)
    return (x, depth) if z is None else (x, depth, z)


def parse_measure(value):
    if value is None:
        return None
    match = re.match(r'^\s*(-?\d+(?:\.\d+)?)\s*(m|ft|feet)?\s*$', str(value), re.I)
    if not match:
        return None
    result = float(match.group(1))
    if (match.group(2) or '').lower() in {'ft', 'feet'}:
        result *= 0.3048
    return result if result > 0 else None


def is_walkable(tags):
    highway = tags.get('highway')
    if not highway:
        return False
    if highway in {'motorway', 'motorway_link', 'trunk', 'trunk_link', 'construction', 'proposed', 'raceway'}:
        return False
    # Motor-road tunnels without explicit pedestrian access are not a verified
    # walking connection. Do not route a visitor through a lake as a surface road.
    if tags.get('tunnel') not in {None, '', 'no'} and highway not in {'footway', 'path', 'steps', 'pedestrian'} and tags.get('foot') not in {'yes', 'designated', 'permissive'}:
        return False
    if tags.get('access') in {'no', 'private'} or tags.get('foot') in {'no', 'private'}:
        return False
    if tags.get('access') in {'agricultural', 'forestry'} and tags.get('foot') != 'yes':
        return False
    return True


def road_width(tags):
    width = parse_measure(tags.get('width')) or parse_measure(tags.get('width:carriageway'))
    if width:
        return width, 'tag' if parse_measure(tags.get('width')) else 'carriageway-tag'
    lanes = tags.get('lanes')
    try:
        if lanes and float(lanes).is_integer() and 0 < float(lanes) <= 30:
            return float(lanes) * ROAD_PROFILES['laneWidthEstimate'], 'lanes-estimate'
    except ValueError:
        pass
    return ROAD_PROFILES['defaultWidths'].get(tags.get('highway'), ROAD_PROFILES['defaultRoadWidth']), 'default-estimate'


def road_render_margin(tags, width):
    sidewalk_width = 0
    if tags.get('highway') not in {'footway', 'path', 'pedestrian', 'steps', 'bridleway', 'cycleway'}:
        for side in ['left', 'right']:
            presence = tags.get(f'sidewalk:{side}', tags.get('sidewalk:both'))
            if presence is None:
                presence = 'yes' if tags.get('sidewalk') in {'both', side} else tags.get('sidewalk')
            if presence == 'yes':
                value = tags.get(f'sidewalk:{side}:width', tags.get('sidewalk:both:width'))
                sidewalk_width = max(sidewalk_width, parse_measure(value) or ROAD_PROFILES['section']['sidewalkWidth'])
    return (width/2+sidewalk_width)*ROAD_PROFILES['section']['miterLimit']


def road_point_windows(points, bounds, padding):
    """Reuse source-wide samples, including context outside the final tile.

    Split only between disconnected runs; never connect distant pieces of a
    hairpin. Final visible geometry is clipped by the existing DEM tile mesh.
    """
    x0, z0, x1, z1 = bounds
    inside = [i for i, (x, _, z) in enumerate(points) if x0-padding <= x <= x1+padding and z0-padding <= z <= z1+padding]
    runs = []
    for i in inside:
        start, end = max(0, i-1), min(len(points), i+2)
        if runs and start <= runs[-1][1]:
            runs[-1][1] = max(end, runs[-1][1])
        else:
            runs.append([start, end])
    return [tuple(run) for run in runs if run[1]-run[0] >= 2]


def road_elevation_windows(first, last, stations, spans, default):
    """Split at zero-delta boundaries so the runtime can drape ground windows."""
    if spans is None:
        yield first, last, default
        return
    start, mode = first, None
    for i in range(first, last-1):
        middle = (stations[i]+stations[i+1])/2
        elevated = any(a < middle < b for a, b in spans)
        if mode is not None and mode != elevated:
            yield start, i+1, mode
            start = i
        mode = elevated
    yield start, last, mode


def road_source_tags(tags):
    """Keep facts needed to interpret a section; unknown dimensions stay unknown."""
    keys = {'highway', 'surface', 'width', 'est_width', 'width:carriageway', 'lanes', 'lane_markings',
            'oneway', 'footway', 'foot', 'access', 'bicycle', 'motor_vehicle', 'bridge', 'tunnel', 'layer'}
    return {k: v for k, v in tags.items() if k in keys or k.startswith(('sidewalk', 'cycleway', 'width:lanes', 'lanes:', 'shoulder', 'kerb'))}


def road_ribbon_frames(source_line, points):
    """Use original way tangents at chunk cuts, not each clipped fragment's caps.

    Positive lateral is right of the way: local Z points south. Bounded miters
    retain parallel band joins at bends without unbounded spikes at hairpins.
    """
    coords = list(source_line.coords)
    cumulative, normals = [0.0], []
    for a, b in zip(coords, coords[1:]):
        dx, dz = b[0]-a[0], b[1]-a[1]
        length = math.hypot(dx, dz)
        cumulative.append(cumulative[-1]+length)
        normals.append((-dz/(length or 1), dx/(length or 1)))
    frames, stations = [], []
    for point_index, (x, _, z) in enumerate(points):
        distance = source_line.project(Point(x, z))
        if source_line.is_closed and distance < 1e-6 and point_index > 0 and stations[-1] > cumulative[-1]/2:
            distance = cumulative[-1]
        i = min(len(normals)-1, max(0, bisect_right(cumulative, distance+1e-6)-1))
        normal = normals[i]
        at_closure = source_line.is_closed and (distance < 1e-6 or abs(distance-cumulative[-1]) < 1e-6)
        if at_closure or i > 0 and abs(distance-cumulative[i]) < 1e-5:
            a, b = (normals[-1], normals[0]) if at_closure else (normals[i-1], normals[i])
            length = math.hypot(a[0]+b[0], a[1]+b[1])
            if length > 1e-6:
                nx, nz = (a[0]+b[0])/length, (a[1]+b[1])/length
                scale = min(ROAD_PROFILES['section']['miterLimit'], 1/max(.01, nx*b[0]+nz*b[1]))
                normal = (nx*scale, nz*scale)
        frames.append([round(v, 7) for v in normal])
        stations.append(round(distance, 3))
    return frames, stations


HEIGHT_PROVENANCE_SCHEMA = 1
HEIGHT_REVIEW_METERS = 1000.0
HEIGHT_REVIEW_LEVELS = 200.0
HEIGHT_REPAIR_DIR = ROOT / 'artifacts' / 'implementation-20261015' / 'height-repair'
HEIGHT_REPAIR_RECEIPT = HEIGHT_REPAIR_DIR / 'height-only-receipt.json'
HEIGHT_REPAIR_BACKUP = HEIGHT_REPAIR_DIR / 'height-only-backup.json.gz'
HEIGHT_REPAIR_REPORT_BACKUP = HEIGHT_REPAIR_DIR / 'data-report-before.json'
HEIGHT_FIELDS = ('height', 'heightSource', 'heightProvenance')


def building_height(tags):
    height = parse_measure(tags.get('height'))
    if height is not None:
        return height, 'height-tag'
    try:
        levels = float(tags.get('building:levels', ''))
        if math.isfinite(levels) and levels > 0:
            return levels * 3.0, 'levels-estimate'
    except (TypeError, ValueError):
        pass
    return 6.0, 'default-estimate'


def building_height_with_provenance(tags, source_type, source_id):
    height, method = building_height(tags)
    raw_height = tags.get('height')
    raw_levels = tags.get('building:levels')
    normalized_height = parse_measure(raw_height)
    try:
        levels = float(raw_levels)
        if not math.isfinite(levels) or levels <= 0:
            levels = None
    except (TypeError, ValueError):
        levels = None

    review_reasons = []
    if normalized_height is None and levels is None:
        review_reasons.append('no-valid-height-or-levels')
    if normalized_height is not None and normalized_height > HEIGHT_REVIEW_METERS:
        review_reasons.append('height-tag-exceeds-review-threshold')
    if levels is not None and levels > HEIGHT_REVIEW_LEVELS:
        review_reasons.append('building-levels-exceed-review-threshold')

    provenance = {
        'schemaVersion': HEIGHT_PROVENANCE_SCHEMA,
        'source': 'OpenStreetMap',
        'sourceType': source_type,
        'sourceId': str(source_id),
        'rawHeightTag': raw_height,
        'rawBuildingLevelsTag': raw_levels,
        'normalizedHeightMeters': normalized_height,
        'adoptedHeightMeters': round(height, 2),
        'method': method,
        'independentMeasurement': False,
        'evidenceNote': 'OSM tags are source claims and are not independent field measurements.',
        'reviewRequired': bool(review_reasons),
        'reviewReasons': review_reasons,
    }
    return height, method, provenance


def unresolved_building_provenance(source_id, reason):
    return {
        'schemaVersion': HEIGHT_PROVENANCE_SCHEMA,
        'source': 'unresolved',
        'sourceType': None,
        'sourceId': str(source_id),
        'method': 'unknown-preserved',
        'independentMeasurement': False,
        'evidenceNote': 'Existing height retained because the source object could not be resolved unambiguously.',
        'reviewRequired': True,
        'reviewReasons': [reason],
    }


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def sha256_bytes(value):
    return hashlib.sha256(value).hexdigest()


def write_bytes_atomic(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.height-tmp')
    temporary.write_bytes(value)
    temporary.replace(path)


def save_json_atomic(path, value):
    write_bytes_atomic(path, json_bytes(value))


def set_height_provenance(building, provenance):
    if 'heightProvenance' in building:
        building['heightProvenance'] = provenance
        return
    reordered = {}
    inserted = False
    for key, value in building.items():
        reordered[key] = value
        if key == 'heightSource':
            reordered['heightProvenance'] = provenance
            inserted = True
    if not inserted:
        reordered['heightProvenance'] = provenance
    building.clear()
    building.update(reordered)


def scene_geometry_digest(chunk):
    scene = {}
    for key, value in chunk.items():
        if key != 'buildings':
            scene[key] = value
            continue
        scene[key] = [
            {k: v for k, v in building.items() if k not in HEIGHT_FIELDS}
            for building in value
        ]
    return sha256_bytes(json_bytes(scene))


def source_index(raw):
    index = {}
    for source_type, collection in (('way', 'ways'), ('relation', 'relations')):
        for row in raw.get(collection, []):
            index.setdefault(str(row.get('id')), []).append((source_type, row))
    return index


def resolve_building_source(source_records):
    if len(source_records) != 1:
        return None, 'missing-or-ambiguous-source-id'
    source_type, row = source_records[0]
    tags = row.get('tags', {})
    if not tags.get('building'):
        return None, 'source-object-has-no-building-tag'
    return (source_type, row), None


def transform_chunk_heights(chunk, index, chunk_name, backup_records, stats, unknown_examples):
    changed = False
    for building_index, building in enumerate(chunk.get('buildings', [])):
        source_id = str(building.get('id', ''))
        resolved, reason = resolve_building_source(index.get(source_id, []))
        if resolved is None:
            desired = {
                'height': building.get('height'),
                'heightSource': building.get('heightSource'),
                'heightProvenance': unresolved_building_provenance(source_id, reason),
            }
            stats['unknownRecords'] += 1
            if len(unknown_examples) < 25:
                unknown_examples.append({'chunk': chunk_name, 'id': source_id, 'reason': reason})
        else:
            source_type, row = resolved
            height, height_source, provenance = building_height_with_provenance(
                row.get('tags', {}), source_type, row.get('id'))
            desired = {
                'height': round(height, 2),
                'heightSource': height_source,
                'heightProvenance': provenance,
            }
            stats['resolvedRecords'] += 1
            stats['methodCounts'][height_source] = stats['methodCounts'].get(height_source, 0) + 1

        if (
            building.get('height') == desired['height']
            and building.get('heightSource') == desired['heightSource']
            and building.get('heightProvenance') == desired['heightProvenance']
        ):
            continue
        old_fields = {
            field: {'present': field in building, 'value': building.get(field)}
            for field in HEIGHT_FIELDS
        }
        backup_records.append({'index': building_index, 'id': source_id, 'fields': old_fields})
        building['height'] = desired['height']
        building['heightSource'] = desired['heightSource']
        set_height_provenance(building, desired['heightProvenance'])
        changed = True
        stats['changedRecords'] += 1
    return changed


def migrate_existing_building_heights():
    if HEIGHT_REPAIR_RECEIPT.exists() or HEIGHT_REPAIR_BACKUP.exists():
        raise RuntimeError(
            f'Height repair evidence already exists at {HEIGHT_REPAIR_DIR}; inspect it or roll back before another migration.')
    if not WORLD_RAW.is_file():
        raise FileNotFoundError(f'OSM source snapshot missing: {WORLD_RAW}')
    if not CHUNKS.is_dir():
        raise FileNotFoundError(f'Chunk directory missing: {CHUNKS}')
    if not REPORT_OUT.is_file():
        raise FileNotFoundError(f'Data report missing: {REPORT_OUT}')

    raw_bytes = WORLD_RAW.read_bytes()
    raw = json.loads(raw_bytes.decode('utf-8'))
    index = source_index(raw)
    source_sha = sha256_bytes(raw_bytes)
    chunk_paths = sorted(CHUNKS.glob('*.json'))
    report_before = REPORT_OUT.read_bytes()
    report = json.loads(report_before.decode('utf-8'))

    chunk_receipts = {}
    backups = {}
    unknown_examples = []
    stats = {'resolvedRecords': 0, 'unknownRecords': 0, 'changedRecords': 0, 'methodCounts': {}}
    for path in chunk_paths:
        before = path.read_bytes()
        chunk = json.loads(before.decode('utf-8'))
        records = []
        before_scene_sha = scene_geometry_digest(chunk)
        changed = transform_chunk_heights(chunk, index, path.name, records, stats, unknown_examples)
        if not changed:
            continue
        after = json_bytes(chunk)
        if before_scene_sha != scene_geometry_digest(chunk):
            raise RuntimeError(f'Non-height scene fields changed while planning {path.name}')
        backups[path.name] = records
        chunk_receipts[path.name] = {
            'beforeSha256': sha256_bytes(before),
            'afterSha256': sha256_bytes(after),
            'sceneSha256': before_scene_sha,
            'changedBuildingRecords': len(records),
        }

    if not backups:
        raise RuntimeError('No building height records require migration; refusing to create an empty repair receipt.')

    report_entry = {
        'schemaVersion': 1,
        'status': 'COMMITTED',
        'source': 'OpenStreetMap',
        'sourceSha256': source_sha,
        'provenanceSchemaVersion': HEIGHT_PROVENANCE_SCHEMA,
        'heightTagsAreIndependentMeasurements': False,
        'chunkFilesScanned': len(chunk_paths),
        'chunkFilesChanged': len(chunk_receipts),
        'buildingRecordsResolved': stats['resolvedRecords'],
        'buildingRecordsUnknown': stats['unknownRecords'],
        'buildingRecordsChanged': stats['changedRecords'],
        'methodCounts': stats['methodCounts'],
        'unknownExamples': unknown_examples,
    }
    updated_report = dict(report)
    updated_report['heightRepair'] = report_entry
    report_after = json_bytes(updated_report)

    backup_payload = {
        'schemaVersion': 1,
        'sourceSha256': source_sha,
        'reportBeforeSha256': sha256_bytes(report_before),
        'reportAfterSha256': sha256_bytes(report_after),
        'chunks': backups,
    }
    backup_bytes = gzip.compress(json_bytes(backup_payload), compresslevel=9, mtime=0)
    backup_sha = sha256_bytes(backup_bytes)

    HEIGHT_REPAIR_DIR.mkdir(parents=True, exist_ok=True)
    HEIGHT_REPAIR_REPORT_BACKUP.write_bytes(report_before)
    HEIGHT_REPAIR_BACKUP.write_bytes(backup_bytes)
    receipt = {
        'schemaVersion': 1,
        'status': 'PREPARED',
        'startedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'sourceSha256': source_sha,
        'sourceUrl': raw.get('source', {}).get('url'),
        'chunkFilesScanned': len(chunk_paths),
        'chunkFilesChanged': len(chunk_receipts),
        'buildingRecordsResolved': stats['resolvedRecords'],
        'buildingRecordsUnknown': stats['unknownRecords'],
        'buildingRecordsChanged': stats['changedRecords'],
        'methodCounts': stats['methodCounts'],
        'unknownExamples': unknown_examples,
        'heightProvenanceSchemaVersion': HEIGHT_PROVENANCE_SCHEMA,
        'heightTagsAreIndependentMeasurements': False,
        'sceneGeometryUnchanged': True,
        'reportBeforeSha256': sha256_bytes(report_before),
        'reportAfterSha256': sha256_bytes(report_after),
        'reportBackup': HEIGHT_REPAIR_REPORT_BACKUP.name,
        'backupFile': HEIGHT_REPAIR_BACKUP.name,
        'backupSha256': backup_sha,
        'chunks': chunk_receipts,
    }
    save_json_atomic(HEIGHT_REPAIR_RECEIPT, receipt)

    try:
        for path in chunk_paths:
            expected = chunk_receipts.get(path.name)
            if expected is None:
                continue
            before = path.read_bytes()
            if sha256_bytes(before) != expected['beforeSha256']:
                raise RuntimeError(f'Chunk changed after migration planning: {path.name}')
            chunk = json.loads(before.decode('utf-8'))
            ignored_records = []
            check_stats = {'resolvedRecords': 0, 'unknownRecords': 0, 'changedRecords': 0, 'methodCounts': {}}
            changed = transform_chunk_heights(chunk, index, path.name, ignored_records, check_stats, [])
            after = json_bytes(chunk)
            if not changed or sha256_bytes(after) != expected['afterSha256']:
                raise RuntimeError(f'Chunk migration no longer matches the prepared hash: {path.name}')
            if scene_geometry_digest(chunk) != expected['sceneSha256']:
                raise RuntimeError(f'Chunk geometry hash mismatch: {path.name}')
            write_bytes_atomic(path, after)

        write_bytes_atomic(REPORT_OUT, report_after)
        receipt['status'] = 'COMMITTED'
        receipt['completedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        save_json_atomic(HEIGHT_REPAIR_RECEIPT, receipt)
    except Exception:
        receipt['status'] = 'PREPARED'
        receipt['interruptedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        save_json_atomic(HEIGHT_REPAIR_RECEIPT, receipt)
        raise

    print(
        f'HEIGHT_ONLY_COMPLETE chunks={receipt["chunkFilesChanged"]}/{len(chunk_paths)} '
        f'buildingRecords={receipt["buildingRecordsChanged"]} resolved={receipt["buildingRecordsResolved"]} '
        f'unknown={receipt["buildingRecordsUnknown"]} sourceSha256={source_sha}',
        flush=True,
    )


def rollback_existing_building_heights():
    if not HEIGHT_REPAIR_RECEIPT.is_file() or not HEIGHT_REPAIR_BACKUP.is_file():
        raise FileNotFoundError(f'Height repair receipt/backup missing under {HEIGHT_REPAIR_DIR}')
    receipt = json.loads(HEIGHT_REPAIR_RECEIPT.read_text(encoding='utf-8'))
    backup_bytes = HEIGHT_REPAIR_BACKUP.read_bytes()
    if sha256_bytes(backup_bytes) != receipt.get('backupSha256'):
        raise RuntimeError('Height backup hash mismatch; refusing rollback.')
    backup = json.loads(gzip.decompress(backup_bytes).decode('utf-8'))
    chunk_backups = backup.get('chunks', {})
    current_chunks = {}
    for name, expected in receipt.get('chunks', {}).items():
        path = CHUNKS / name
        current = path.read_bytes()
        digest = sha256_bytes(current)
        if digest not in {expected['beforeSha256'], expected['afterSha256']}:
            raise RuntimeError(f'Chunk changed since migration and cannot be safely rolled back: {name}')
        current_chunks[name] = (path, current, digest, expected)

    report_current = REPORT_OUT.read_bytes()
    report_digest = sha256_bytes(report_current)
    if report_digest not in {receipt['reportBeforeSha256'], receipt['reportAfterSha256']}:
        raise RuntimeError('data-report.json changed since migration; refusing to overwrite it during rollback.')

    for name, (path, current, digest, expected) in current_chunks.items():
        if digest == expected['beforeSha256']:
            continue
        chunk = json.loads(current.decode('utf-8'))
        for record in chunk_backups.get(name, []):
            building = chunk['buildings'][record['index']]
            if str(building.get('id', '')) != record['id']:
                raise RuntimeError(f'Building index/id mismatch during rollback in {name}')
            for field, saved in record['fields'].items():
                if saved['present']:
                    if field == 'heightProvenance':
                        set_height_provenance(building, saved['value'])
                    else:
                        building[field] = saved['value']
                else:
                    building.pop(field, None)
        restored = json_bytes(chunk)
        if sha256_bytes(restored) != expected['beforeSha256']:
            raise RuntimeError(f'Rollback did not restore original chunk hash: {name}')
        write_bytes_atomic(path, restored)

    if report_digest == receipt['reportAfterSha256']:
        original_report = HEIGHT_REPAIR_REPORT_BACKUP.read_bytes()
        if sha256_bytes(original_report) != receipt['reportBeforeSha256']:
            raise RuntimeError('Original data report backup hash mismatch.')
        write_bytes_atomic(REPORT_OUT, original_report)

    receipt['status'] = 'ROLLED_BACK'
    receipt['rolledBackAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    save_json_atomic(HEIGHT_REPAIR_RECEIPT, receipt)
    print(f'HEIGHT_ONLY_ROLLBACK_COMPLETE chunks={len(current_chunks)}', flush=True)


def way_line(row):
    coords = [(n[1], n[2]) for n in row.get('nodes', [])]
    if len(coords) < 2:
        return None
    try:
        return LineString(coords)
    except Exception:
        return None


def way_polygon(row):
    nodes = row.get('nodes', [])
    coords = [(n[1], n[2]) for n in nodes]
    if len(coords) < 4 or coords[0] != coords[-1]:
        return None
    try:
        geom = Polygon(coords)
        if not geom.is_valid:
            geom = geom.buffer(0)
        return geom if not geom.is_empty else None
    except Exception:
        return None


def relation_polygon(relation, ways):
    outer, inner = [], []
    for m in relation.get('members', []):
        if m.get('type') != 'w':
            continue
        row = ways.get(int(m['ref']))
        poly = way_polygon(row) if row else None
        if poly is None:
            line = way_line(row) if row else None
            if line is None:
                continue
            (inner if m.get('role') == 'inner' else outer).append(line)
        else:
            (inner if m.get('role') == 'inner' else outer).append(poly.boundary)
    def polygonize_group(lines):
        if not lines:
            return None
        polys = list(polygonize(unary_union(lines)))
        return unary_union(polys) if polys else None
    out = polygonize_group(outer)
    if out is None:
        return None
    holes = polygonize_group(inner)
    if holes is not None:
        out = out.difference(holes)
    return out if not out.is_empty else None


def extract_lines(geometry):
    if geometry is None or geometry.is_empty:
        return []
    if geometry.geom_type == 'LineString':
        return [geometry]
    if geometry.geom_type == 'MultiLineString' or geometry.geom_type == 'GeometryCollection':
        rows = []
        for child in geometry.geoms:
            rows.extend(extract_lines(child))
        return rows
    return []


def extract_polygons(geometry):
    if geometry is None or geometry.is_empty:
        return []
    if geometry.geom_type == 'Polygon':
        return [geometry]
    if geometry.geom_type in {'MultiPolygon', 'GeometryCollection'}:
        rows = []
        for child in geometry.geoms:
            rows.extend(extract_polygons(child))
        return rows
    return []


def line_to_world(line):
    return [(x, z) for x, z in [to_world(lon, lat) for lon, lat in line.coords]]


def polygon_to_world(poly):
    return Polygon([to_world(lon, lat) for lon, lat in poly.exterior.coords],
                   [[to_world(lon, lat) for lon, lat in ring.coords] for ring in poly.interiors])


def polygon_payload(poly, precision=SOURCE_COORDINATE_DECIMALS):
    coordinate = (lambda value: value) if precision is None else (lambda value: round(value, precision))
    payload = {'polygon': [[coordinate(x), coordinate(z)] for x, z in poly.exterior.coords]}
    holes = [[[coordinate(x), coordinate(z)] for x, z in ring.coords] for ring in poly.interiors]
    if holes:
        payload['holes'] = holes
    return payload



def building_payload(building, polygon, sample_ground=None, *, datum_reference=None):
    # Preserve the producer's source contract during every full map regeneration.
    result = {'id': str(building['id']), 'name': building['name'],
            'height': round(building['height'], 2), 'heightSource': building['heightSource'],
            'heightProvenance': building['heightProvenance'], **polygon_payload(polygon)}
    if 'assetSource' in building:
        result['assetSource'] = building['assetSource']
    if 'structure' in building:
        if sample_ground is None:
            raise ValueError('Building volumes require the shared source terrain datum')
        for field in ('structure', 'volumeBounds', 'facadeBounds'):
            result[field] = building[field]
        result['facadeFootprint'] = footprint_payload(building['facadeGeometry'])
        result['sourceFootprint'] = footprint_payload(building['geometry'])
        result['baseDatum'] = shared_datum(building['datumGeometry'], sample_ground)
    canonical = building.get('geometry')
    if canonical is not None and not polygon.equals(canonical):
        if sample_ground is None:
            raise ValueError('Clipped building requires the canonical terrain sampler')
        result['sourceFootprint'] = footprint_payload(canonical)
        if 'baseDatum' not in result:
            result['baseDatum'] = shared_datum(canonical, sample_ground)
    # A source building's elevation reference must not move when shoreline
    # production changes the surrounding terrain. Grounding geometry joins
    # that stable reference to the visible/walkable surface at runtime.
    if sample_ground is not None and 'baseDatum' not in result:
        result['baseDatum'] = shared_datum(canonical if canonical is not None else polygon, sample_ground)
    if datum_reference is not None and 'baseDatum' in result:
        result['baseDatum']['reference'] = datum_reference
    return result


def collect_building_sources(raw, boundary_raw=None):
    """Preserve source entities before any composition or chunk clipping."""
    boundary_raw = boundary_raw if boundary_raw is not None else shape(raw['boundary'])
    ways = {int(row['id']): row for row in raw['ways']}
    sources, rejected = [], []
    for kind, rows in (('way', raw['ways']), ('relation', raw.get('relations', []))):
        for row in rows:
            tags = row.get('tags', {})
            if tags.get('type') == 'building' or not any(tags.get(k) not in {None, '', 'no'} for k in ('building', 'building:part')):
                continue
            geom = way_polygon(row) if kind == 'way' else relation_polygon(row, ways)
            key = f"{kind}/{row['id']}"
            if geom is None or geom.is_empty:
                rejected.append({'sourceKey': key, 'reason': 'unresolved-source-polygon'})
                continue
            polygons = extract_polygons(geom.intersection(boundary_raw))
            if not polygons:
                rejected.append({'sourceKey': key, 'reason': 'outside-administrative-boundary'})
                continue
            height, height_source, provenance = building_height_with_provenance(tags, kind, row['id'])
            sources.extend({'id': int(row['id']), 'name': tags.get('name'), 'height': height,
                            'heightSource': height_source, 'heightProvenance': provenance,
                            'assetSource': asset_source(tags, kind, row['id']),
                            'geometry': transform_geom(world_transform, polygon)} for polygon in polygons)
    return sources, rejected


def volume_audit_payload(audit, raw):
    """JSON source catalogue including unresolved objects, never a fidelity claim."""
    def serial(value):
        if hasattr(value, 'geom_type'):
            return mapping(value)
        if isinstance(value, dict):
            return {k: serial(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [serial(v) for v in value]
        return value
    return {**serial(audit), 'units': 'metres', 'source': 'OpenStreetMap source claims; not surveyed',
            'sourceSha256': hashlib.sha256(WORLD_RAW.read_bytes()).hexdigest(),
            'buildingRelations': [r for r in raw.get('relations', []) if r['tags'].get('type') == 'building'],
            'limitation': 'Unresolved dimensions and parent/volume conflicts remain explicit; outline fallback is development geometry, not completed reconstruction.'}


def blocks_walk_clearance(building, clearance=1.9):
    """Use vertical occupancy rather than the shadow of an upper structure."""
    bounds = building.get('volumeBounds')
    if bounds:
        return bounds['minHeight'] < clearance and bounds['maxHeight'] > 0
    tags = building.get('assetSource', {}).get('tags', {})
    low = parse_measure(tags.get('min_height')) or 0
    if not low:
        try:
            minimum, levels = float(tags.get('building:min_level', 0)), float(tags.get('building:levels', 0))
            if 0 < minimum < levels:
                low = building['height'] * minimum / levels
        except (TypeError, ValueError):
            pass
    if tags.get('building') in {'roof', 'carport'} and not low:
        low = max(0, building['height'] - .3)
    if low >= building['height']:
        low = 0
    return low < clearance


def densify(coords, maximum=15.0):
    if len(coords) < 2:
        return coords
    out = [coords[0]]
    for a, b in zip(coords, coords[1:]):
        length = math.hypot(b[0] - a[0], b[1] - a[1])
        steps = max(1, math.ceil(length / maximum))
        for i in range(1, steps + 1):
            t = i / steps
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def terrain_triangle_stations(road, spacing):
    """Station cuts at grid axes and the x+z diagonals of its DEM triangles."""
    station = 0.0
    coords = list(road['worldLine'].coords)
    for (x, z), (nx, nz) in zip(coords, coords[1:]):
        length = math.hypot(nx-x, nz-z)
        yield station
        for a, b in ((x, nx), (z, nz), (x+z, nx+nz)):
            for i in range(math.floor(min(a,b)/spacing)+1, math.ceil(max(a,b)/spacing)):
                yield station+length*(i*spacing-a)/(b-a)
        station += length
    yield station


def collect_terrain_tiles(boundary_world):
    minx, minz, maxx, maxz = boundary_world.bounds
    lon0, lat0 = to_geo(minx, maxz)
    lon1, lat1 = to_geo(maxx, minz)
    receipt = fetch_hgt_tiles((lon0, lat0, lon1, lat1))
    receipt['attribution'] = ATTRIBUTION[1]
    save_json(TERRAIN_RECEIPT, receipt)
    return receipt['failures']


def collect_legacy_terrarium_tiles(boundary_world):
    minx, minz, maxx, maxz = boundary_world.bounds
    lon0, lat1 = to_geo(minx, maxz)
    lon1, lat0 = to_geo(maxx, minz)
    xa, ya = fetch_world.tile_xy(lon0, lat0, ZOOM)
    xb, yb = fetch_world.tile_xy(lon1, lat1, ZOOM)
    n = 2 ** ZOOM
    tiles = [(ZOOM, x, y) for x in range(max(0, math.floor(min(xa, xb)) - 1), min(n - 1, math.floor(max(xa, xb)) + 1) + 1)
             for y in range(max(0, math.floor(min(ya, yb)) - 1), min(n - 1, math.floor(max(ya, yb)) + 1) + 1)]
    print(f'DEM zoom={ZOOM} tiles={len(tiles)}', flush=True)
    failures = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch_world.fetch_tile, tile): tile for tile in tiles}
        for i, future in enumerate(as_completed(futures), 1):
            try:
                future.result()
            except Exception as exc:
                failures.append({'tile': list(futures[future]), 'error': str(exc)})
            if i % 10 == 0 or i == len(futures):
                print(f'DEM fetched={i}/{len(futures)} failures={len(failures)}', flush=True)
    save_json(TERRAIN_RECEIPT, {
        'provider': 'AWS Open Data elevation-tiles-prod Terrarium', 'zoom': ZOOM, 'tiles': [list(t) for t in tiles],
        'retrievedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'urlTemplate': 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
        'encoding': 'Terrarium RGB: (R*65536+G*256+B)/256-32768 metres',
        'attribution': ATTRIBUTION[1], 'failures': failures,
        'tileEvidence': [{'tile': list(tile), 'bytes': (RAW / 'terrain' / str(tile[0]) / str(tile[1]) / f'{tile[2]}.png').stat().st_size,
                          'sha256': hashlib.sha256((RAW / 'terrain' / str(tile[0]) / str(tile[1]) / f'{tile[2]}.png').read_bytes()).hexdigest()}
                         for tile in tiles if (RAW / 'terrain' / str(tile[0]) / str(tile[1]) / f'{tile[2]}.png').exists()],
    })
    return failures


def make_legacy_terrarium_sampler():
    @lru_cache(maxsize=64)
    def pixels(tx, ty):
        path = RAW / 'terrain' / str(ZOOM) / str(tx) / f'{ty}.png'
        if not path.is_file():
            return None
        return Image.open(path).convert('RGB').load()

    def sample_pixel(px, py):
        tx, ty = px // TILE_SIZE, py // TILE_SIZE
        image = pixels(tx, ty)
        if image is None:
            raise FileNotFoundError(f'DEM tile {ZOOM}/{tx}/{ty} missing')
        red, green, blue = image[px % TILE_SIZE, py % TILE_SIZE]
        return (red * 65536 + green * 256 + blue) / 256 - 32768

    def elevation(lon, lat):
        tx, ty = fetch_world.tile_xy(lon, lat, ZOOM)
        px, py = tx * TILE_SIZE, ty * TILE_SIZE
        x0, y0 = math.floor(px), math.floor(py)
        fx, fy = px - x0, py - y0
        h00, h10 = sample_pixel(x0, y0), sample_pixel(x0 + 1, y0)
        h01, h11 = sample_pixel(x0, y0 + 1), sample_pixel(x0 + 1, y0 + 1)
        return (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy
    return elevation


def make_elevation_sampler():
    return make_hgt_sampler()


class DSU:
    def __init__(self): self.parent, self.rank = {}, {}
    def add(self, value): self.parent.setdefault(value, value); self.rank.setdefault(value, 0)
    def find(self, value):
        p = self.parent[value]
        if p != value: self.parent[value] = self.find(p)
        return self.parent[value]
    def union(self, a, b):
        self.add(a); self.add(b); ra, rb = self.find(a), self.find(b)
        if ra == rb: return
        if self.rank[ra] < self.rank[rb]: ra, rb = rb, ra
        self.parent[rb] = ra
        if self.rank[ra] == self.rank[rb]: self.rank[ra] += 1


def main():
    global DATA, CHUNKS, MANIFEST_OUT, GRAPH_OUT, MAP_OUT, REPORT_OUT, POI_POS_OUT, ROAD_PROFILES_PATH, ROAD_PROFILES
    parser = argparse.ArgumentParser()
    parser.add_argument('--output-dir', help='workspace-contained staging data directory for formal production verification')
    parser.add_argument('--clearance-trial', type=Path, help='JSON list of candidate components for an isolated full rebuild')
    parser.add_argument('--road-profile-source', type=Path, help='frozen road-profiles.json for a clearance trial')
    parser.add_argument('--no-fetch-dem', action='store_true', help='reuse already cached tiles only')
    parser.add_argument('--skip-extract', action='store_true', help='reuse changsha-world.osm.json if present')
    parser.add_argument('--production-boundary', type=Path, help='versioned WGS84 urban production GeoJSON')
    height_mode = parser.add_mutually_exclusive_group()
    height_mode.add_argument('--height-only', action='store_true',
                             help='migrate heights/provenance in existing chunks without rebuilding geometry')
    height_mode.add_argument('--rollback-height-only', action='store_true',
                             help='restore chunk height fields from the recorded height-only backup')
    args = parser.parse_args()
    if args.clearance_trial and (not args.output_dir or args.height_only or args.rollback_height_only):
        parser.error('--clearance-trial requires a full staged rebuild')
    if args.road_profile_source:
        if not args.clearance_trial or args.road_profile_source.name != 'road-profiles.json':
            parser.error('--road-profile-source requires a clearance trial and a road-profiles.json input')
        ROAD_PROFILES_PATH = args.road_profile_source.resolve()
    road_profile_source = ROAD_PROFILES_PATH.read_bytes()
    ROAD_PROFILES = json.loads(road_profile_source)
    if args.output_dir:
        staged = (ROOT / args.output_dir).resolve()
        if staged == ROOT or ROOT not in staged.parents or staged == DATA.resolve() or DATA.resolve() in staged.parents:
            raise ValueError('Staging output must be inside this project workspace')
        DATA, CHUNKS = staged, staged / 'chunks'
        MANIFEST_OUT, GRAPH_OUT, MAP_OUT = DATA / 'world-manifest.json', DATA / 'graph.json', DATA / 'map.json'
        REPORT_OUT, POI_POS_OUT = DATA / 'data-report.json', DATA / 'poi-positions.json'
    if args.height_only:
        migrate_existing_building_heights()
        return
    if args.rollback_height_only:
        rollback_existing_building_heights()
        return
    if not args.skip_extract or not WORLD_RAW.is_file() or not BOUNDARY_RAW.is_file():
        extract_region()
    raw = json.loads(WORLD_RAW.read_text(encoding='utf-8'))
    boundary_raw = shape(raw['boundary'])
    production_scope = None
    if args.production_boundary:
        from urban_scope import load_boundary, digest
        scope_doc, scope_geometry = load_boundary(args.production_boundary)
        if scope_geometry.difference(boundary_raw).area > 1e-10:
            raise ValueError('Production boundary extends outside the verified source region')
        boundary_raw = boundary_raw.intersection(scope_geometry)
        production_scope = {'id': scope_doc['features'][0]['properties']['id'],
                            'version': scope_doc['features'][0]['properties']['version'],
                            'boundaryFile': 'data/urban-boundary.geojson',
                            'boundarySha256': digest(args.production_boundary), 'source': scope_doc['source']}
    elif (ROOT / 'data/poi-curation.json').exists() and json.loads((ROOT / 'data/poi-curation.json').read_text(encoding='utf-8')).get('deliveryScope'):
        raise ValueError('Current delivery is urban; an explicit --production-boundary is required')
    prepare(boundary_raw)
    boundary = transform_geom(world_transform, boundary_raw)
    ways_by_id = {int(row['id']): row for row in raw['ways']}
    relation_features = []
    for relation in raw.get('relations', []):
        if relation['tags'].get('type') == 'building':
            continue
        geom = relation_polygon(relation, ways_by_id)
        if geom and geom.intersects(boundary_raw):
            relation_features.append((relation, geom))

    roads, all_roads, buildings, water_bodies, landuses, waterway_lines = [], [], [], [], [], []
    waterway_sources = []
    water_relation_outers = {int(m['ref']) for relation, _ in relation_features if is_open_water(relation['tags'])
                             for m in relation['members'] if m.get('type') == 'w' and m.get('role') != 'inner'}
    def add_water(source_key, tags, geometry, shape_basis):
        full = transform_geom(world_transform, geometry)
        clipped = set_precision(full.intersection(boundary), .01)
        if clipped.is_empty:
            return
        water_bodies.append({'sourceKey': source_key, 'name': tags.get('name'), 'kind': water_kind(tags),
                             'sourceTags': dict(tags), 'shapeBasis': shape_basis,
                             'geometry': clipped, 'shoreGeometry': full.boundary.intersection(boundary)})
    relation_member_ids = set()
    way_by_id = {}
    width_sources, building_height_sources, waterway_buffer_defaults = {}, {}, {}
    for row in raw['ways']:
        way_by_id[int(row['id'])] = row
        tags = row.get('tags', {})
        line = way_line(row)
        if line is None:
            continue
        poly = way_polygon(row)
        if tags.get('highway'):
            clipped = line.intersection(boundary_raw)
            for segment in extract_lines(clipped):
                if len(segment.coords) >= 2:
                    width, width_source = road_width(tags)
                    width_sources[width_source] = width_sources.get(width_source, 0) + 1
                    road = {'id': int(row['id']), 'tags': tags, 'geometry': transform_geom(world_transform, segment),
                            'worldLine': transform_geom(world_transform, line), 'width': width, 'widthSource': width_source, 'renderMargin': road_render_margin(tags, width), 'walkable': is_walkable(tags),
                            'bridge': tags.get('bridge') not in {None, '', 'no'}, 'sourceNodes': row['nodes']}
                    all_roads.append(road)
                    if road['walkable']:
                        roads.append(road)
        if poly is not None and poly.intersects(boundary_raw):
            clipped = poly.intersection(boundary_raw)
            if is_open_water(tags) and int(row['id']) not in water_relation_outers:
                add_water(f'way/{row["id"]}', tags, poly, {'method': 'OSM-mapped-banks'})
            if tags.get('landuse') or tags.get('leisure') == 'park' or tags.get('natural') in {'wood', 'wetland'}:
                kind = tags.get('landuse') or tags.get('leisure') or tags.get('natural')
                claim = {'sourceKey': f'way/{row["id"]}', 'tags': {k: tags[k] for k in ('landuse', 'leisure', 'natural', 'surface', 'landcover') if k in tags}}
                landuses.extend((kind, set_precision(transform_geom(world_transform, p), .01), claim) for p in extract_polygons(clipped))
    for relation, geom in relation_features:
        tags = relation['tags']
        relation_member_ids.update(int(m['ref']) for m in relation['members'] if m.get('type') == 'w')
        clipped = geom.intersection(boundary_raw)
        polygons = [transform_geom(world_transform, p) for p in extract_polygons(clipped)]
        if is_open_water(tags):
            add_water(f'relation/{relation["id"]}', tags, geom, {'method': 'OSM-multipolygon-banks-and-islands'})
        if tags.get('landuse') or tags.get('leisure') == 'park' or tags.get('natural') in {'wood', 'wetland'}:
            kind = tags.get('landuse') or tags.get('leisure') or tags.get('natural')
            claim = {'sourceKey': f'relation/{relation["id"]}', 'tags': {k: tags[k] for k in ('landuse', 'leisure', 'natural', 'surface', 'landcover') if k in tags}}
            landuses.extend((kind, set_precision(p, .01), claim) for p in polygons)

    source_buildings, rejected_building_sources = collect_building_sources(raw, boundary_raw)
    buildings, building_volume_audit = compose_building_volumes(source_buildings, raw.get('relations', []))
    building_volume_audit['rejectedSourceEntities'] = rejected_building_sources
    for source_building in source_buildings:
        method = source_building['heightSource']
        building_height_sources[method] = building_height_sources.get(method, 0) + 1

    # Mapped banks take priority, including their islands. Line buffers only fill
    # genuinely unmapped reaches, never duplicate the river or fill island holes.
    mapped_water_envelope = mapped_envelope(water_bodies)
    for row in raw['ways']:
        tags = row.get('tags', {})
        waterway = tags.get('waterway')
        # Culverts/covered drains are below a real road or terrain, not surface water.
        if tags.get('tunnel') not in {None, '', 'no'} or tags.get('covered') == 'yes':
            continue
        if waterway not in {'river', 'stream', 'canal', 'ditch', 'drain'} or way_polygon(row) is not None:
            continue
        line = way_line(row)
        if line is None or not line.intersects(boundary_raw):
            continue
        width = parse_measure(tags.get('width'))
        if width is None:
            width = {'river': 20.0, 'canal': 8.0, 'stream': 2.5, 'ditch': 1.5, 'drain': 1.0}[waterway]
            waterway_buffer_defaults[waterway] = waterway_buffer_defaults.get(waterway, 0) + 1
        center = transform_geom(world_transform, line.intersection(boundary_raw))
        for segment in extract_lines(center):
            if not segment.intersects(boundary):
                continue
            waterway_sources.append({'sourceKey': f'way/{row["id"]}', 'name': tags.get('name'), 'geometry': segment,
                                     'sourceNodes': [[n[0], *to_world(n[1], n[2])] for n in row['nodes']], 'tags': dict(tags)})
            waterway_lines.append({'id': int(row['id']), 'name': tags.get('name'), 'kind': waterway,
                                   'points': [[round(x, 2), round(z, 2)] for x, z in segment.coords]})
            exposed, shores = unmapped_channel(segment, width, mapped_water_envelope, boundary)
            exposed = set_precision(exposed, .01)
            if exposed.is_empty:
                continue
            water_bodies.append({'sourceKey': f'way/{row["id"]}', 'name': tags.get('name'), 'kind': waterway,
                                 'sourceTags': dict(tags), 'shapeBasis': {'method': 'OSM-centerline-buffer-estimate', 'width': width, 'widthBasis': 'OSM-width' if parse_measure(tags.get('width')) else 'kind-default-estimate'},
                                 'geometry': exposed, 'shoreGeometry': shores})

    # Named tourism/historic/leisure candidates; source IDs remain suitable for later POI reconciliation.
    places = []
    for row in raw.get('nodes', []):
        tags = row.get('tags', {})
        places.append({'name': tags.get('name') or tags.get('name:zh') or tags.get('int_name'), 'lon': row['lon'], 'lat': row['lat'],
                       'osmType': 'node', 'osmId': int(row['id']), 'tags': tags})
    for row in raw['ways']:
        tags = row.get('tags', {})
        named = any(tags.get(k) for k in ('name', 'name:zh', 'int_name'))
        if tags.get('tourism') in {'hotel', 'guest_house'} or not named or (not any(k in tags for k in ('tourism', 'historic', 'leisure')) and tags.get('name') != '五一广场'):
            continue
        geom = way_polygon(row)
        if geom is None:
            geom = way_line(row)
        if geom is None or not geom.intersects(boundary_raw):
            continue
        point = geom.intersection(boundary_raw).representative_point()
        places.append({'name': tags.get('name') or tags.get('name:zh') or tags.get('int_name'), 'lon': point.x, 'lat': point.y,
                       'osmType': 'way', 'osmId': int(row['id']), 'tags': tags})
    for relation, geom in relation_features:
        tags = relation['tags']
        if tags.get('tourism') not in {'hotel', 'guest_house'} and any(tags.get(k) for k in ('name', 'name:zh', 'int_name')) and any(k in tags for k in ('tourism', 'historic', 'leisure')):
            point = geom.intersection(boundary_raw).representative_point()
            places.append({'name': tags.get('name') or tags.get('name:zh') or tags.get('int_name'), 'lon': point.x, 'lat': point.y,
                           'osmType': 'relation', 'osmId': int(relation['id']), 'tags': tags})

    dem_failures = [] if args.no_fetch_dem else collect_terrain_tiles(boundary)
    if args.no_fetch_dem:
        dem_failures = []
        cached_source = json.loads(TERRAIN_RECEIPT.read_text(encoding='utf-8'))
        if cached_source.get('format') != 'skadi-hgt':
            raise ValueError('Current production uses raw HGT; acquire it once with --fetch-dem')
        for tile in cached_source['tileEvidence']:
            path = RAW / 'terrain-hgt' / f'{tile["tile"]}.hgt.gz'
            if hashlib.sha256(path.read_bytes()).hexdigest() != tile['sha256']:
                raise ValueError(f'HGT cache identity changed: {tile["tile"]}')
    elevation = make_elevation_sampler()
    missing_dem_points = 0
    def height_at(lon, lat):
        nonlocal missing_dem_points
        try:
            return elevation(lon, lat)
        except FileNotFoundError:
            missing_dem_points += 1
            return None

    @lru_cache(maxsize=100000)
    def surface_grid_height(ix, iz, gx, gz):
        lon, lat = to_geo((ix + gx / (GRID - 1)) * CHUNK_SIZE, (iz + gz / (GRID - 1)) * CHUNK_SIZE)
        h = height_at(lon, lat)
        return None if h is None else round(h, 2)

    def shared_ground(x, z):
        return sample_grid_ground(x, z, CHUNK_SIZE, GRID, surface_grid_height)

    source_ground = shared_ground

    unique_water = {}
    for body in water_bodies:
        previous = unique_water.get(body['sourceKey'])
        if previous:
            previous['geometry'] = unary_union([previous['geometry'], body['geometry']])
            previous['shoreGeometry'] = unary_union([previous['shoreGeometry'], body['shoreGeometry']])
        else:
            unique_water[body['sourceKey']] = body
    water_bodies = list(unique_water.values())
    channel_ground_cuts(water_bodies, boundary)
    # Water levels are estimated from the source DEM triangles; the shared ground
    # that walking/roads/graph read then carries the bank contract derived from
    # those levels. Buildings retain the ungraded source reference separately.
    controls, control_source_sha = read_hydraulic_controls(raw, ROOT/'data/raw/hunan-latest.osm.pbf', ROOT/'data/raw/hunan-latest.osm.source.json', to_world)
    hydrology = {'sourcePbfSha256': control_source_sha}
    prepare_water_bodies(water_bodies, waterway_sources, lambda x,z: height_at(*to_geo(x,z)), shared_ground, controls=controls, hydrology=hydrology)
    hydrology['bankContinuations'] = derive_bank_continuations(water_bodies, hydrology, controls)
    banked_terrain = BankedTerrain(water_bodies, surface_grid_height, CHUNK_SIZE, BANK_GRID, source_resolution=GRID)
    def banked_ground(x, z):
        return sample_grid_ground(x, z, CHUNK_SIZE, BANK_GRID, banked_terrain.grid_height)
    # Road profiles and navigation must see exactly the derived grid that is
    # constructed by the renderer, while the source DEM remains stored intact.
    shared_ground = make_graded_ground(TERRAIN_GRADING['fields'], CHUNK_SIZE, banked_terrain, surface_grid_height)
    waters = [body['geometry'] for body in water_bodies]
    save_json(DATA / 'water-bodies.json', {'schemaVersion': 1, 'units': 'metres', 'datum': 'EGM96',
              'sourceSha256': hashlib.sha256(WORLD_RAW.read_bytes()).hexdigest(), 'bankModel': bank_model(GRID, BANK_GRID),
              'methodReferences': ['https://www.usgs.gov/ngp-standards-and-specifications/lidar-base-specification-digital-elevation-model-surface',
                                   'https://dev.epicgames.com/documentation/en-us/unreal-engine/water-body-actors-in-unreal-engine'],
              'externalLevelClaims': [{'sourceKey': 'relation/8727387', 'value': 29.70, 'datum': 'Yellow Sea', 'scenario': 'hub normal storage',
                                       'url': 'https://hunan.gov.cn/topic/fx2024/hnxd24/202406/t20240629_33341267.html',
                                       'adopted': False, 'reason': 'No verified transformation to the terrain EGM96 datum; not a dated local water observation'}],
              'hydrology': hydrology, 'bodies': [body_claim(b) for b in water_bodies]})
    validate_water_continuity(json.loads((DATA/'water-bodies.json').read_text(encoding='utf-8')))

    # Resolve the elevation of a shared node once. A long main bridge's profile
    # anchors connecting ramps instead of letting each way create a vertical seam.
    # Structural owners include main carriageways and covered connectors even
    # when pedestrian navigation excludes them. Do not drop a physical deck
    # before resolving its native shared junction heights.
    structural_roads={r['id']:r for r in all_roads}
    deck_bindings=resolve_declared_deck_offsets(ROAD_PROFILES.get('deckBindings',[]),structural_roads,ROAD_PROFILES['section'])
    walking_bridge_nodes={n[0] for r in roads if r['bridge'] for n in r['sourceNodes']}
    structural_owners=[r for r in all_roads if not r['walkable'] and r['bridge'] and any(n[0] in walking_bridge_nodes for n in r['sourceNodes'])]
    render_roads=[*roads,*structural_owners]

    def ribbon_stations(road):
        for coords in extract_lines(road['geometry']):
            for p in densify(list(coords.coords), ROAD_PROFILES['maximumSourceSpacing']):
                yield road['worldLine'].project(Point(p))

    frozen = load_frozen_anchors()
    frozen_nodes = {node[0]: node for node in frozen['nodes']}
    historical = json.loads((ROOT/'tests/fixtures/r182-clearance-baseline.json').read_bytes())
    road_profiles, bridge_node_heights, bridge_evidence = compile_bridge_profiles(
        all_roads, shared_ground, to_world, ROAD_PROFILES['bridge'], deck_bindings,
        component_adoptions=ROAD_PROFILES.get('componentAdoptions', ()),
        component_trials=json.loads(args.clearance_trial.read_text(encoding='utf-8')) if args.clearance_trial else (),
        roadbands={r['id'] for r in render_roads}, ribbon_stations=ribbon_stations,
        terrain_breaks=lambda road: terrain_triangle_stations(road, CHUNK_SIZE/(BANK_GRID-1)),
        frozen_anchors=frozen_nodes, legacy_adoptions=historical['componentAdoptions'])
    controlled_approaches={int(key.split('/')[1]) for a in bridge_evidence['deckLinks']['applied'] for key in a.get('approachWays',[])}
    save_json(DATA / 'bridge-elevations.json', bridge_evidence)

    # Real OSM node IDs only. Do not connect spatially close but differently identified ends.
    graph_nodes = {}
    edge_map = {}
    dsu = DSU()
    graph_water_tree = STRtree(waters) if waters else None
    ground_buildings = [b['geometry'] for b in buildings if blocks_walk_clearance(b)]
    graph_building_tree = STRtree(ground_buildings) if ground_buildings else None
    collision_rejected = {'water': 0, 'building': 0}
    collision_samples = []
    excluded_ways = sum(not road['walkable'] for road in all_roads)
    for road in roads:
        row = way_by_id.get(road['id'])
        if not row or not is_walkable(row.get('tags', {})):
            continue
        nodes = row['nodes']
        node_lonlat = {int(node[0]): (node[1], node[2]) for node in nodes}
        allowed = []
        for node_index, (node_id, lon, lat) in enumerate(nodes):
            point = Point(lon, lat)
            if not boundary_raw.covers(point):
                allowed.append(None)
                continue
            x, z = to_world(lon, lat)
            y = shared_ground(x, z)
            if y is None:
                allowed.append(None)
                continue
            y = bridge_node_heights.get(node_id, y)
            graph_nodes[int(node_id)] = [int(node_id), x, y, z]
            dsu.add(int(node_id))
            allowed.append((int(node_id), x, y, z))
        for a, b in zip(allowed, allowed[1:]):
            if a is None or b is None:
                continue
            lonlat_a = node_lonlat.get(a[0])
            lonlat_b = node_lonlat.get(b[0])
            if not lonlat_a or not lonlat_b or not boundary_raw.covers(LineString([lonlat_a, lonlat_b])):
                continue
            d = math.hypot(b[1] - a[1], b[3] - a[3])
            if d <= 0:
                continue
            world_edge = LineString([(a[1], a[3]), (b[1], b[3])])
            conflict = None
            if not road['bridge'] and graph_water_tree is not None and len(graph_water_tree.query(world_edge, predicate='intersects')):
                conflict = 'water'
            elif graph_building_tree is not None and len(graph_building_tree.query(world_edge, predicate='intersects')):
                conflict = 'building'
            if conflict:
                collision_rejected[conflict] += 1
                if len(collision_samples) < 100:collision_samples.append({'roadId':road['id'],'from':a[0],'to':b[0],'conflict':conflict})
                continue
            key = (a[0], b[0]) if a[0] <= b[0] else (b[0], a[0])
            edge_map[key] = [a[0], b[0], d]
            dsu.union(a[0], b[0])

    # Only an explicit source-backed, solved shared-deck contact may bridge
    # distinct native node identities. Runtime still traces body support.
    if production_scope and any(graph_nodes.get(n) != point for n, point in frozen_nodes.items()):
        raise ValueError('Historical frozen graph elevations changed')

    explicit_joins=declared_deck_graph_joins(deck_bindings,bridge_evidence['deckLinks']['applied'],structural_roads,graph_nodes)
    for edge in explicit_joins:
        key=tuple(sorted(edge[:2]))
        if key in edge_map:raise ValueError('Declared deck contact duplicates an existing source edge')
        edge_map[key]=edge;dsu.union(edge[0],edge[1])

    node_components = {}
    for node_id in dsu.parent:
        root = dsu.find(node_id)
        node_components[root] = node_components.get(root, 0) + 1
    components = len(node_components)
    largest_component = max(node_components.values(), default=0)

    # Render and graph share the constrained source profile and native-node joins.
    def road_world_points(road, line=None):
        geometry = road['geometry'] if line is None else line
        output = []
        coords = densify(list(geometry.coords), ROAD_PROFILES['maximumSourceSpacing'])
        source = road['sourceNodes']
        profile = road_profiles.get(road['id'])
        if profile and (profile.get('networkCorrection') or profile.get('deckProfile')):
            # Keep every physical correction knot in the rendered cap; a
            # coarser display ribbon must not erase a clearance peak.
            knots = [s for s,_ in profile.get('networkCorrection',[])+profile.get('deckProfile',[])]
            if 'componentGroundSpans' in profile:
                knots = {s for span in profile['componentGroundSpans'] for s in span
                         if all(abs(d-s)>1e-6 for d in profile['cumulative'])}
            extra = [road['worldLine'].interpolate(s) for s in knots]
            coords = sorted({*map(tuple,coords),*((p.x,p.y) for p in extra if geometry.distance(p)<1e-6)},key=lambda p:geometry.project(Point(p)))
        for x, z in coords:
            lon, lat = to_geo(x, z)
            y = shared_ground(x, z)
            if y is None:
                continue
            if profile and len(source) >= 2 and profile['length'] > 0:
                along = road['worldLine'].project(Point(x,z))
                fitted = resolved_height(road, profile, along, bridge_node_heights)
                y = fitted if road['bridge'] or road['tags'].get('tunnel') not in {None,'','no'} else y + fitted - profile_height(profile, along)
            output.append([x, y, z])
        return output

    road_map = []
    for road in all_roads:
        for line in extract_lines(road['geometry']):
            pts = [[x, z] for x, z in densify(list(line.coords))]
            if len(pts) >= 2:
                road_map.append({'id': road['id'], 'kind': road['tags'].get('highway'), 'name': road['tags'].get('name'),
                                 'walkable': road['walkable'], 'points': pts})

    road_geoms = [r['geometry'] for r in render_roads]
    building_geoms = [r['geometry'] for r in buildings]
    water_geoms = waters
    landuse_geoms = [geom for _, geom, _ in landuses]
    road_tree = STRtree(road_geoms) if road_geoms else None
    maximum_road_margin = max((road['renderMargin'] for road in render_roads), default=0)
    building_tree = STRtree(building_geoms) if building_geoms else None
    water_tree = STRtree(water_geoms) if water_geoms else None
    landuse_tree = STRtree(landuse_geoms) if landuse_geoms else None
    def building_ground(x, z):
        return source_ground(x, z)
    bounds = boundary.bounds
    corner_a, corner_b = to_geo(bounds[0] - CHUNK_SIZE, bounds[3] + CHUNK_SIZE), to_geo(bounds[2] + CHUNK_SIZE, bounds[1] - CHUNK_SIZE)
    cover_source = ground_cover.GroundCover(lambda x, z: (ORIGIN_LON + np.asarray(x) / (R * COS_LAT) * 180 / math.pi, ORIGIN_LAT - np.asarray(z) / R * 180 / math.pi),
                                            (min(corner_a[0], corner_b[0]), min(corner_a[1], corner_b[1]), max(corner_a[0], corner_b[0]), max(corner_a[1], corner_b[1])))
    cover_stats = {'cells': 0, 'byLayer': {}, 'trees': 0}
    min_ix, max_ix = math.floor(bounds[0] / CHUNK_SIZE), math.floor(bounds[2] / CHUNK_SIZE)
    min_iz, max_iz = math.floor(bounds[1] / CHUNK_SIZE), math.floor(bounds[3] / CHUNK_SIZE)
    chunks = {}
    skipped_boundary_cells = 0
    skipped_dem_chunks = []
    height_source_counts = {'dem': 0, 'missing': 0}
    building_asset_instances, building_asset_cross_instances = 0, 0
    building_asset_types = {}

    def tree_rows(tree, records, cell):
        if tree is None:
            return []
        indices = tree.query(cell, predicate='intersects')
        return [(int(i), records[int(i)]) for i in indices]

    for iz in range(min_iz, max_iz + 1):
        for ix in range(min_ix, max_ix + 1):
            cell = set_precision(box(ix * CHUNK_SIZE, iz * CHUNK_SIZE, (ix + 1) * CHUNK_SIZE, (iz + 1) * CHUNK_SIZE), .01)
            if not boundary.intersects(cell):
                continue
            clipped_boundary = boundary.intersection(cell)
            if clipped_boundary.is_empty:
                skipped_boundary_cells += 1
                continue
            terrain = banked_terrain.export_terrain(ix, iz)
            if terrain is None:
                skipped_dem_chunks.append(f'{ix}_{iz}')
                height_source_counts['missing'] += sum(surface_grid_height(ix, iz, gx, gz) is None for gz in range(GRID) for gx in range(GRID))
                continue
            height_source_counts['dem'] += len(terrain['heights'])
            chunk_roads = []
            for _, road in tree_rows(road_tree, render_roads, cell.buffer(maximum_road_margin)):
                if road['geometry'].distance(cell) > road['renderMargin']:
                    continue
                if '_ribbonPoints' not in road:
                    road['_ribbonPoints'] = road_world_points(road)
                    road['_ribbonFrames'], road['_ribbonStations'] = road_ribbon_frames(road['worldLine'], road['_ribbonPoints'])
                    source_nodes={round(d,6):n[0] for d,n in zip(road_profiles[road['id']]['cumulative'],road['sourceNodes'])}
                    road['_ribbonNativeNodes']=[source_nodes.get(round(road['worldLine'].project(Point(p[0],p[2])),6)) for p in road['_ribbonPoints']]
                profile = road_profiles[road['id']]
                default_elevated = road['bridge'] or road['tags'].get('tunnel') not in {None, '', 'no'} or any(abs(bridge_node_heights.get(n[0], y) - y) > .01 for n,y in zip(road['sourceNodes'], profile['dem']) if y is not None)
                windows = road_point_windows(road['_ribbonPoints'], cell.bounds, road['renderMargin']+ROAD_PROFILES['maximumSourceSpacing'])
                for first, last, elevated in (section for a,b in windows for section in
                        road_elevation_windows(a, b, road['_ribbonStations'], profile.get('componentGroundSpans'), default_elevated)):
                    pts = road['_ribbonPoints'][first:last]
                    if len(pts) >= 2:
                        frames, stations = road['_ribbonFrames'][first:last], road['_ribbonStations'][first:last]
                        chunk_roads.append({'id': str(road['id']), 'kind': road['tags'].get('highway'), 'name': road['tags'].get('name'),
                                            'surface': road['tags'].get('surface'), 'walkable': road['walkable'],
                                            'sourceTags': road_source_tags(road['tags']), 'widthSource': road['widthSource'],
                                            'widthProvenance': {'method': road['widthSource'], 'rawWidth': road['tags'].get('width'), 'rawCarriagewayWidth': road['tags'].get('width:carriageway'), 'rawLanes': road['tags'].get('lanes'), 'defaultClass': road['tags'].get('highway') if road['widthSource'] == 'default-estimate' else None},
                                            'frames': frames, 'stations': stations, 'sourceLength': round(road['worldLine'].length, 3), 'renderMargin': round(road['renderMargin'], 4),
                                            'nativeNodeIds': road['_ribbonNativeNodes'][first:last],
                                            'structuralOwner': not road['walkable'],
                                            'elevationMode': 'elevated' if elevated else 'ground',
                                            'width': round(road['width'], 2), 'bridge': road['bridge'], 'tunnel': road['tags'].get('tunnel') not in {None, '', 'no'}, 'layer': road['tags'].get('layer', '0'), 'points': [[round(v, 2) for v in p] for p in pts]})
                        if road['bridge']:
                            chunk_roads[-1]['elevationClaim'] = {'method': bridge_evidence['method'], 'estimated': True, 'baselineArch': ROAD_PROFILES['bridge']['archEstimate'], 'adoptedArch': road_profiles[road['id']]['arch'], 'evidence': 'data/bridge-elevations.json'}
                            if road_profiles[road['id']].get('networkCorrection'):
                                chunk_roads[-1]['elevationClaim']['networkCorrection'] = bridge_evidence['network']['method']
                        elif road['id'] in controlled_approaches or elevated and 'componentGroundSpans' in profile:
                            chunk_roads[-1]['elevationClaim'] = {'method':'native-joined-controlled-deck-approach',
                                'estimated':True,'basis':'DEM baseline with bounded shared-node approach fit; not surveyed',
                                'evidence':'data/bridge-elevations.json'}
            chunk_buildings = []
            for _, building in tree_rows(building_tree, buildings, cell):
                for polygon in extract_polygons(building['geometry'].intersection(cell)):
                    asset_payload = building_payload(building, polygon, building_ground,
                                                     datum_reference='ungraded-source-DEM; estimate, not survey')
                    datum = asset_payload.get('baseDatum')
                    if datum and grading_may_affect(TERRAIN_GRADING['fields'],datum['x'],datum['z'],CHUNK_SIZE/(GRID-1)):
                        before, after = banked_ground(datum['x'],datum['z']), shared_ground(datum['x'],datum['z'])
                        if before is None or after is None:
                            raise ValueError('Building datum has no shared grading correction')
                        datum['terrainGrading'] = {'datum':TERRAIN_GRADING['datum'],'correction':round(after-before,6),
                                                   'basis':'shared source-grid terrain correction; original source datum retained'}
                    chunk_buildings.append(asset_payload)
                    building_asset_instances += 1
                    building_asset_cross_instances += int(is_cross_chunk_asset(asset_payload, ix, iz, CHUNK_SIZE))
                    source_tags = asset_payload['assetSource']['tags']
                    asset_type = source_tags.get('building:part') or source_tags.get('building', 'unknown')
                    building_asset_types[asset_type] = building_asset_types.get(asset_type, 0) + 1
            chunk_water = []
            local_water = []
            for index, geom in tree_rows(water_tree, waters, cell):
                body = water_bodies[index]
                clipped_water = set_precision(geom.intersection(cell), .01)
                # Quantize canonical inputs once, then use full precision for
                # shared Boolean cut edges. Rounding each derived mask again
                # moves a shoreline to different sides in different consumers.
                local_water.append(set_precision(clipped_water, 0))
                shores = chunk_shores(body, cell)
                cuts = chunk_ground_cuts(body, cell)
                joins = chunk_water_joins(body, cell)
                for part, polygon in enumerate(extract_polygons(clipped_water)):
                    chunk_water.append({**body_claim(body), **polygon_payload(polygon), 'shoreLines': shores if part == 0 else [],
                                        'groundCutLines': cuts if part == 0 else [],
                                        'groundCutBasis': 'derived soil cut at exposed estimated water extent; not a surveyed bank or revetment' if cuts else None})
                    if part == 0 and joins:
                        chunk_water[-1].update(sourceShoreLines=chunk_shores(body, cell, source=True),
                                              waterJoinLines=joins, continuationNodes=body['continuationNodes'])
            water_mask = unary_union(local_water)
            dry_ground = [polygon_payload(p, None) for p in extract_polygons(exclude_open_water(cell, water_mask))] if local_water else None
            chunk_landuse = []
            for _, (kind, geom, claim) in tree_rows(landuse_tree, landuses, cell):
                for polygon in extract_polygons(exclude_open_water(geom.intersection(cell), water_mask)):
                    chunk_landuse.append({'kind': kind, **claim, **polygon_payload(polygon, None)})
            key = f'{ix}_{iz}'
            cover_layers, cover_payload = cover_source.chunk(ix, iz, CHUNK_SIZE)
            # Trees stand only on tree-class cells, clear of the rendered road
            # margin, buildings and open water of this chunk.
            tree_blocked = [Polygon(b['polygon'], b.get('holes', [])).buffer(0.4) for b in chunk_buildings + chunk_water]
            # A non-navigable structural overpass does not reserve the ground
            # beneath it. Keep the existing public-path vegetation exclusion;
            # merely adding its physical owner must not erase ground trees.
            tree_blocked += [LineString([(p[0], p[2]) for p in r['points']]).buffer(r['renderMargin'] + 1.5) for r in chunk_roads if r['walkable'] and len(r['points']) > 1]
            cover_payload['trees'] = ground_cover.tree_points(cover_layers, ix, iz, CHUNK_SIZE, tree_blocked)
            cover_stats['cells'] += cover_layers.size
            for layer, count in zip(*np.unique(cover_layers, return_counts=True)):
                cover_stats['byLayer'][ground_cover.LAYERS[int(layer)]] = cover_stats['byLayer'].get(ground_cover.LAYERS[int(layer)], 0) + int(count)
            cover_stats['trees'] += len(cover_payload['trees']) // 4
            payload = {'key': key, 'ix': ix, 'iz': iz,
                       'terrain': terrain,
                       'roads': chunk_roads, 'buildings': chunk_buildings, 'water': chunk_water, 'landuse': chunk_landuse,
                       'groundCover': cover_payload}
            if dry_ground is not None:
                payload['dryGround'] = dry_ground
            if production_scope and frozen_roadbands(chunk_roads, frozen_nodes) != frozen['roadbands'].get(key, []):
                raise ValueError(f'Historical frozen roadband points changed in {key}')
            save_json(CHUNKS / f'{key}.json', payload)
            chunks[key] = f'data/chunks/{key}.json'
            if len(chunks) % 250 == 0:
                print(f'CHUNKS written={len(chunks):,}', flush=True)

    if production_scope and set(frozen['roadbands']) - chunks.keys():
        raise ValueError('Historical frozen roadband chunks missing')

    # Select an actual graph node near the named Wuyi Square candidate; otherwise leave start unresolved.
    square = next((p for p in places if p['name'] == '五一广场'), None)
    start = None
    if square and graph_nodes:
        sx, sz = to_world(square['lon'], square['lat'])
        nearby = sorted((n for n in graph_nodes.values() if math.hypot(n[1] - sx, n[3] - sz) <= 500),
                        key=lambda n: math.hypot(n[1] - sx, n[3] - sz))
        nearest = None
        for candidate in nearby:
            point = Point(candidate[1], candidate[3])
            building_ids = building_tree.query(point) if building_tree else []
            if not any(building_geoms[int(i)].contains(point) for i in building_ids):
                nearest = candidate
                break
        if nearest is not None:
            gap = math.hypot(nearest[1] - sx, nearest[3] - sz)
            start = {'x': nearest[1], 'y': nearest[2], 'z': nearest[3],
                     'source': {'poi': {'osmType': square['osmType'], 'osmId': square['osmId'], 'name': square['name']},
                                'roadNodeId': nearest[0], 'snapDistanceMeters': round(gap, 2), 'method': 'nearest in-boundary walkable OSM node'}}

    boundary_world_polys = []
    for polygon in extract_polygons(boundary):
        boundary_world_polys.append([[round(x, 2), round(z, 2)] for x, z in polygon.exterior.coords])
    map_water = []
    for body, geom in zip(water_bodies, waters):
        for polygon in extract_polygons(geom):
            map_water.append({'sourceKey': body['sourceKey'], 'kind': body['kind'], 'name': body['name'], **polygon_payload(polygon)})
    map_payload = {'bounds': {'minX': bounds[0], 'maxX': bounds[2], 'minZ': bounds[1], 'maxZ': bounds[3]},
                   'boundary': boundary_world_polys, 'roads': road_map, 'water': map_water,
                   'waterways': waterway_lines,
                   'places': places}
    map_payload['productionScope'] = production_scope
    edges = list(edge_map.values())
    graph_payload = {'nodes': list(graph_nodes.values()), 'edges': edges, 'snapRadius': 150,
                     'source': {'provider': 'OpenStreetMap PBF', 'walkingFilter': 'public/highway filter; native node joins and explicitly sourced solved-deck contacts; route body validation remains required', 'declaredDeckJoins':len(explicit_joins)}}
    graph_payload['productionScope'] = production_scope
    source = raw['source']
    report = {
        'status': 'PARTIAL' if dem_failures or skipped_dem_chunks or start is None else 'DATA_READY_NOT_MVP_VALIDATED',
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'sources': {'osm': {'url': source.get('url'), 'sourcePage': source.get('sourcePage'), 'license': source.get('license'),
                            'attribution': source.get('attribution'), 'retrievedAt': source.get('retrievedAt'),
                            'bytes': source.get('actualBytes'), 'sha256': source.get('actualSha256'),
                            'relationId': raw['boundaryRelationId'], 'adminLevel': json.loads(BOUNDARY_RAW.read_text(encoding='utf-8')).get('adminLevel')},
                    'dem': {'provider': TERRAIN_PROVIDER, 'format': 'skadi-hgt', 'zoom': None, 'tileCount': len(json.loads(TERRAIN_RECEIPT.read_text(encoding='utf-8')).get('tiles', [])),
                            'failures': dem_failures, 'licenseAttribution': ATTRIBUTION[1]}},
        'coverage': {'chunks': len(chunks), 'skippedBoundaryCells': skipped_boundary_cells, 'skippedDemChunks': skipped_dem_chunks,
                     'boundsMeters': map_payload['bounds'], 'fullAdministrativePolygonUsed': production_scope is None,
                     'productionScope': production_scope},
        'features': {'walkableRoadWaySegments': len(roads), 'allRoadWaySegments': len(all_roads), 'roadMapLines': len(road_map), 'buildingPolygons': len(buildings), 'waterPolygons': len(waters),
                     'waterBodies': {'sourceEntities': len(water_bodies), 'levelSurfaces': sum(b['surface']['mode']=='level' for b in water_bodies),
                                     'flowProfiles': sum(b['surface']['mode']=='flow-profile' for b in water_bodies), 'heightBasis': 'labelled EGM96 DEM estimate; no OSM ele survey tags',
                                     'wetlandIsOpenWater': False, 'bufferPolicy': 'mapped banks and island envelopes take priority',
                                     'bankTerrain': {'clampedGridVertices': banked_terrain.clamped_points, 'adjustedGridVertices': banked_terrain.adjusted_points, **bank_model(GRID, BANK_GRID)}},
                     'groundCover': {'cells': cover_stats['cells'], 'shares': {k: round(v / max(1, cover_stats['cells']), 4) for k, v in sorted(cover_stats['byLayer'].items())},
                                     'trees': cover_stats['trees'], 'source': ground_cover.SOURCE['id']},
                     'landusePolygons': len(landuses), 'namedPoiCandidates': len(places), 'graphNodes': len(graph_nodes), 'graphEdges': len(edges),
                     'walkableConnectedComponents': components, 'largestComponentNodes': largest_component,
                     'roadsExcludedForAccessOrClass': excluded_ways, 'waterwayBufferDefaults': waterway_buffer_defaults,
                     'collisionRejectedEdges': collision_rejected, 'collisionConflictSamples': collision_samples,
                     'roadWidthSources': width_sources, 'buildingHeightSources': building_height_sources},
        'start': start, 'demMissingGridSamples': missing_dem_points, 'demMissingChunks': len(skipped_dem_chunks),
        'limitations': [
            'OSM is an openly contributed snapshot, not a completeness guarantee for every road, building, footpath, access restriction or POI.',
            'Skadi raw HGT is source elevation context, not surveyed ground elevation; the source 17x17 triangulated field is subdivided to 65x65 near shores and retained at 17x17 elsewhere. All ordinary road surfaces share those triangles; refinement adds no survey precision.',
            'Buildings lacking height/levels tags use a labeled 6m graybox default; road widths use tagged width/lanes or labeled defaults.',
            'Open waterway centerlines without mapped bank polygons are buffered using tagged width or explicit kind-based approximate defaults.',
            'Waterways tagged as tunnels/culverts or covered are excluded from surface-water collision geometry.',
            'Water surfaces are source-wide level lakes or OSM-directed river profiles estimated from HGT, constrained below sampled banks. This is a static EGM96 model, not surveyed or live water levels. Wetland alone is not an open-water claim.',
            'The shared terrain grid is cut/filled at source shores to a game bank model (water+0.1 m to water+1 m, rivers 4 m, canals 3 m) and eased back to the HGT DEM; adjusted vertices are a production rule, not surveyed embankments.',
            'Ground cover between mapped features comes from ESA WorldCover 2021 (10 m classes resampled to 8 m cells); trees are placed procedurally on tree-class cells clear of roads/buildings/water. Neither is a survey of current surfaces or individual trees.',
            'Bridge centerlines retain endpoint DEM and a minimum arch estimate; source-separated crossings constrain clearance and shared native nodes carry adjustments into ramps. Parameters and unresolved source conflicts are recorded in bridge-elevations.json; not surveyed heights.',
            'Shared road nodes use one elevation; where approximate bridge profiles disagree, the longer main-bridge profile anchors ramps and correction offsets blend into connected road segments. This is continuity modeling, not surveyed deck height.',
            'Graph connectivity reflects explicit shared OSM node IDs; disconnected components are retained and never patched with invented links.',
            'Navigation excludes source-conflicting edges through buildings or unbridged surface water, matching current scene collisions; original road/water/building geometries remain intact. This is a game passability filter, not a claim of real-world road closure.',
            'Motor-road tunnels without explicit pedestrian access are excluded from walking routes. Other tunnels remain eligible for passability checks, but underwater tunnels and roads overlapping building footprints are currently blocked because the required interiors/vertical collision model are undeveloped.',
            'This data preparation does not validate landmark reconstruction, browser performance, photo export or full MVP acceptance.',
        ],
    }
    save_json(MAP_OUT, map_payload)
    save_json(GRAPH_OUT, graph_payload)
    save_json(POI_POS_OUT, {'source': 'OSM PBF; coordinate candidates only; not merged into canonical POIs', 'records': places})
    save_json(MANIFEST_OUT, {'schemaVersion': 1, 'origin': {'lon': ORIGIN_LON, 'lat': ORIGIN_LAT}, 'chunkSize': CHUNK_SIZE,
                             'bounds': map_payload['bounds'], 'start': start, 'chunks': chunks,
                             'productionScope': production_scope,
                             'roadSections': {'schemaVersion': 1, 'profilesFile': 'data/road-profiles.json', 'profilesSha256': hashlib.sha256(road_profile_source).hexdigest(), 'elevationsFile': 'data/bridge-elevations.json', 'elevationsSha256': hashlib.sha256((DATA/'bridge-elevations.json').read_bytes()).hexdigest(), 'heightDatum': TERRAIN_GRADING['datum'], 'tiling': 'source-wide samples and section-width buffer; final mesh clipped to DEM cells'},
                             'waterBodies': {'schemaVersion': 1, 'catalogFile': 'data/water-bodies.json', 'catalogSha256': hashlib.sha256((DATA / 'water-bodies.json').read_bytes()).hexdigest(), 'surfaceDefinition': 'source-wide level or directed flow profile; shared render and passage query'},
                             'terrain': {'provider': TERRAIN_PROVIDER, 'format': 'skadi-hgt', 'zoom': None, 'gridSchemaVersion': 2, 'resolution': 'per-chunk',
                                         'sourceResolution': GRID, 'shoreResolution': BANK_GRID, 'resolutions': [GRID, BANK_GRID],
                                         'sourceSampleSpacingMeters': CHUNK_SIZE / (GRID - 1), 'shoreSampleSpacingMeters': CHUNK_SIZE / (BANK_GRID - 1),
                                         'refinement': 'same source triangles; shore-local subdivision; not additional measurements', 'verticalAccuracy': 'not surveyed', 'grading': TERRAIN_GRADING},
                             'groundCover': {'schemaVersion': ground_cover.SCHEMA, 'cellMetres': ground_cover.CELL, 'layers': ground_cover.LAYERS,
                                             'treeSpacingMetres': ground_cover.TREE_SPACING, 'treeLimitPerChunk': ground_cover.TREE_LIMIT,
                                             'encoding': 'runs: base64 (layer,length<=255) byte pairs, rows along +Z; trees: flat [x dm, z dm, scale %, shade] from chunk origin',
                                             'source': ground_cover.SOURCE},
                             'attribution': ATTRIBUTION})
    save_json(REPORT_OUT, report)
    if production_scope:
        write_environment_catalog(DATA,MANIFEST_OUT,to_world,boundary_path=args.production_boundary)
    if ROAD_PROFILES_PATH.resolve() != (DATA / 'road-profiles.json').resolve():
        (DATA / 'road-profiles.json').write_bytes(road_profile_source)
    save_json(DATA / 'building-assemblies.json', volume_audit_payload(building_volume_audit, raw))
    save_json(DATA / 'building-assets.json', {
        'assetSchemaVersion': 1, 'units': 'metres',
        'sourceSha256': hashlib.sha256(WORLD_RAW.read_bytes()).hexdigest(),
        'source': 'OpenStreetMap source claims; no independent measurement',
        'instances': building_asset_instances, 'crossChunkInstances': building_asset_cross_instances,
        'buildingVolumeSchemaVersion': 1, 'sourceParts': building_volume_audit['partCount'],
        'sourceTypeInstances': building_asset_types,
        'scope': 'source asset metadata, not complete real-scene appearance'})
    compile_building_exteriors(DATA)
    print(f'COMPLETE chunks={len(chunks)} nodes={len(graph_nodes)} edges={len(edges)} components={components} largest={largest_component} start={bool(start)} missingDemChunks={len(skipped_dem_chunks)}', flush=True)


if __name__ == '__main__':
    main()
