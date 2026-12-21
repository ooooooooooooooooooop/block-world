"""Reconcile the city POI catalog against source claims and nine OSM subareas.

This stage runs after link_pois.py. It preserves source identities and null
coordinates, exports the same records to CSV, and never invents an entrance.
"""
from __future__ import annotations

import argparse
from collections import Counter
import copy
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))


def _shapely():
    from shapely.geometry import LineString, Point, Polygon, mapping, shape
    from shapely.ops import unary_union
    return LineString, Point, Polygon, mapping, shape, unary_union

DISTRICTS = ('芙蓉区', '天心区', '岳麓区', '开福区', '雨花区', '望城区', '长沙县', '浏阳市', '宁乡市')
BOUNDARY_SOURCE_ID = 'osm-changsha-subareas-20261014'
FAMILY_BY_CATEGORY = {
    '公园': ['vegetation', 'furniture'],
    '博物馆': ['building', 'interior'], '美术馆': ['building', 'interior'],
    '历史文化': ['heritage'], '历史建筑': ['heritage', 'building'],
    '寺庙': ['heritage', 'building'], '故居': ['heritage', 'interior'],
    '故居/纪念馆': ['heritage', 'interior'],
    '历史街区': ['building', 'frontage'], '步行街': ['building', 'frontage'],
    '街区游览点': ['building', 'frontage'], '古镇': ['heritage', 'frontage'],
    '线性景观': ['waterfront'], '湖泊游览区': ['waterfront', 'vegetation'],
    '洲岛景区': ['waterfront', 'vegetation'], '洲岛游览点': ['waterfront', 'vegetation'],
    '山岳景区': ['vegetation'], '山岳游览点': ['vegetation'], '森林游览点': ['vegetation'],
    '雕塑地标': ['sculpture'], '文化建筑': ['building', 'interior'],
    '文化场馆组团': ['building', 'interior'], '城市地标': ['building', 'frontage'],
    '乡村游览点': ['rural'], '考古遗址': ['heritage'],
    '考古遗址与博物馆': ['heritage', 'interior'],
}


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def write(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def read_curation():
    return load(ROOT / 'data/poi-curation.json')


def apply_curation(records, curation):
    """Source claims are inputs, so a full rebuild can reproduce the review."""
    index = {p['id']: p for p in records}
    if len(index) != len(records):
        raise ValueError('Duplicate POI IDs')
    for item in curation.get('additionalPois', []):
        if item['id'] not in index:
            p = {'aliases': [], 'grade': None, 'position': None, 'world': None, 'model': None,
                 'parentId': None, 'status': 'official_non_a_listed',
                 'locationStatus': 'unlocated', 'modelStatus': 'not-started',
                 'districtResolution': 'official-source-affiliation', **copy.deepcopy(item)}
            p['administrativeLocationRaw'] = item['district']
            records.append(p)
            index[p['id']] = p
    for item in curation.get('overrides', []):
        if item['id'] not in index:
            raise ValueError(f"Curation refers to missing POI {item['id']}")
        p = index[item['id']]
        if 'parentId' in item:
            p.setdefault('relationshipOriginalParentId', p.get('parentId'))
            p['parentId'] = item['parentId']
        for key in ('district', 'districts', 'relatedPoiIds'):
            if key in item:
                if key == 'district':
                    p.setdefault('districtOriginal', p.get('district'))
                p[key] = copy.deepcopy(item[key])
        if item.get('role'):
            p['contentRole'] = item['role']
        p['aliases'] = list(dict.fromkeys([*p.get('aliases', []), *item.get('aliases', [])]))
        p['sourceIds'] = list(dict.fromkeys([*p.get('sourceIds', []), *item['sourceIds']]))
        p['curationEvidence'] = {'sourceIds': item['sourceIds'], 'reason': item['reason']}
        if p.get('contentRole') in {'site-group', 'editorial-group'}:
            p['position'] = p['world'] = None
            p['locationStatus'] = 'group-use-components'
    return records


def extract_districts(data_dir):
    """Follow the city's actual subarea relations, not an assumed admin_level."""
    import osmium
    from extract_region import BoundaryWayPass, polygon_from_members, tags_of
    _, _, _, mapping, shape, unary_union = _shapely()
    city_path = data_dir / 'raw/changsha-boundary.osm.json'
    city = load(city_path)
    pbf = data_dir / 'raw/hunan-latest.osm.pbf'
    receipt = load(data_dir / 'raw/hunan-latest.osm.source.json')
    actual_sha = sha256(pbf)
    if actual_sha != receipt['sha256'] or pbf.stat().st_size != receipt['bytes']:
        raise ValueError('PBF differs from its source receipt')
    if city['source']['actualSha256'] != actual_sha:
        raise ValueError('City boundary and county boundary use different PBF snapshots')
    ids = {m['ref'] for m in city['relation']['members'] if m['type'] == 'r' and m['role'] == 'subarea'}

    class Subareas(osmium.SimpleHandler):
        def __init__(self):
            super().__init__()
            self.rows = []

        def relation(self, rel):
            if int(rel.id) in ids:
                self.rows.append({'id': int(rel.id), 'tags': tags_of(rel),
                                  'members': [{'type': str(m.type), 'ref': int(m.ref), 'role': m.role} for m in rel.members]})

    # libosmium on Windows requires an ASCII relative filename.
    old_cwd = Path.cwd()
    os.chdir(ROOT)
    try:
        relative_pbf = pbf.resolve().relative_to(ROOT).as_posix()
        relations = Subareas()
        relations.apply_file(relative_pbf, locations=False)
        names = [r['tags'].get('name') for r in relations.rows]
        if len(names) != 9 or set(names) != set(DISTRICTS):
            raise ValueError(f'Expected the nine named city subareas, got {names}')
        way_ids = {m['ref'] for r in relations.rows for m in r['members'] if m['type'] == 'w'}
        ways = BoundaryWayPass(way_ids)
        ways.apply_file(relative_pbf, locations=True, idx='flex_mem')
    finally:
        os.chdir(old_cwd)
    if set(ways.ways) != way_ids:
        raise ValueError('Incomplete subarea boundary member ways')
    features, polygons = [], []
    for rel in sorted(relations.rows, key=lambda r: DISTRICTS.index(r['tags']['name'])):
        geom = polygon_from_members(rel['members'], ways.ways)
        if geom is None or not geom.is_valid or geom.geom_type not in {'Polygon', 'MultiPolygon'}:
            raise ValueError(f"Invalid boundary for {rel['tags']['name']}")
        polygons.append(geom)
        features.append({'type': 'Feature', 'geometry': mapping(geom), 'properties': {
            'name': rel['tags']['name'], 'relationId': rel['id'], 'rawTags': rel['tags'],
            'sourceUrl': f"https://www.openstreetmap.org/relation/{rel['id']}",
            'memberWayIds': [m['ref'] for m in rel['members'] if m['type'] == 'w']}})
    union = unary_union(polygons)
    city_geom = shape(city['geojson'])
    difference = city_geom.symmetric_difference(union).area / city_geom.area
    overlap = max(0, (sum(p.area for p in polygons) - union.area) / city_geom.area)
    if difference > 1e-10 or overlap > 1e-10:
        raise ValueError(f'Subareas do not partition the city: difference={difference}, overlap={overlap}')
    result = {'type': 'FeatureCollection', 'schemaVersion': 1, 'sourceId': BOUNDARY_SOURCE_ID,
              'source': {**receipt, 'actualSha256': actual_sha, 'cityRelationId': city['relation']['id'],
                         'cityBoundarySha256': sha256(city_path)},
              'validation': {'districts': 9, 'memberWays': len(way_ids), 'resolvedWays': len(ways.ways),
                             'cityDifferenceRatio': difference, 'overlapRatio': overlap,
                             'rawDivisionCodesUsed': False},
              'features': features}
    write(data_dir / 'district-boundaries.geojson', result)
    return result


def district_hits(position, features):
    _, Point, _, _, _, _ = _shapely()
    point = Point(position['lon'], position['lat'])
    return [f for f in features if f[1].covers(point)]


def geometry_district_hits(geometry, features):
    """Point contact alone does not put a polygon/line inside a district."""
    area = geometry.geom_type in {'Polygon', 'MultiPolygon'}
    measure = geometry.area if area else geometry.length
    result = []
    for feature in features:
        intersection = geometry.intersection(feature[1])
        shared = intersection.area if area else intersection.length
        if shared > (1e-14 if area else 1e-10):
            result.append((feature, shared / measure if measure else 0))
    return result


def source_geometries(data_dir, records):
    """Reuse original named-object geometry without altering city chunks."""
    from extract_region import polygon_from_members
    LineString, _, Polygon, _, _, _ = _shapely()
    raw = load(data_dir / 'raw/changsha-world.osm.json')
    ways = {int(row['id']): row for row in raw['ways']}
    relations = {int(row['id']): row for row in raw['relations']}
    result = {}
    for p in records:
        position = p.get('position') or {}
        key = (position.get('osmType'), position.get('osmId'))
        kind, oid = key
        geom = None
        if kind == 'way' and oid in ways:
            coords = [(n[1], n[2]) for n in ways[oid]['nodes']]
            if len(coords) >= 2:
                geom = Polygon(coords).buffer(0) if len(coords) >= 4 and coords[0] == coords[-1] else LineString(coords)
        elif kind == 'relation' and oid in relations:
            members = relations[oid]['members']
            if all(m['type'] != 'r' and (m['type'] != 'w' or m['ref'] in ways) for m in members):
                geom = polygon_from_members(members, ways)
        if geom is not None and not geom.is_empty:
            result[key] = geom
    return result


def validate_relationships(records):
    index = {p['id']: p for p in records}
    for p in records:
        for related in p.get('relatedPoiIds', []):
            if related not in index or related == p['id']:
                raise ValueError(f"Invalid related POI on {p['id']}: {related}")
        seen = {p['id']}
        current = p
        while current.get('parentId'):
            parent = current['parentId']
            if parent not in index or parent in seen:
                raise ValueError(f"Invalid/cyclic parent relation at {p['id']}: {parent}")
            seen.add(parent)
            current = index[parent]


def reconcile_records(records, boundaries, boundary_sha, curation, geometries=None):
    _, _, _, _, shape, _ = _shapely()
    apply_curation(records, curation)
    validate_relationships(records)
    overrides = {p['id']: p for p in curation['overrides']}
    features = [(f['properties'], shape(f['geometry'])) for f in boundaries['features']]
    changes = []
    for p in records:
        p.setdefault('districtOriginal', p.get('district'))
        old = p.get('district')
        claim = overrides.get(p['id'], {})
        position = p.get('position')
        if position:
            point_hits = district_hits(position, features)
            geometry = (geometries or {}).get((position.get('osmType'), position.get('osmId')))
            geometry_hits = geometry_district_hits(geometry, features) if geometry is not None else []
            hits = [f for f, _ in geometry_hits] if geometry is not None else point_hits
            p['districtEvidence'] = {'method': 'osm-source-geometry-intersection' if geometry is not None else 'wgs84-point-covered-by-osm-subarea',
                                     'sourceId': BOUNDARY_SOURCE_ID, 'boundarySha256': boundary_sha,
                                     'positionSource': position['source'],
                                     'matchedDistricts': [f[0]['name'] for f in hits],
                                     'relationIds': [f[0]['relationId'] for f in hits],
                                     'scope': 'named-object-geometry' if geometry is not None else 'representative-point-only'}
            if geometry is not None:
                p['districtEvidence'].update(geometrySource='data/raw/changsha-world.osm.json',
                    geometryType=geometry.geom_type, pointDistricts=[f[0]['name'] for f in point_hits],
                    intersectionRatios={f[0]['name']: round(ratio, 8) for f, ratio in geometry_hits})
            if len(hits) == 1:
                p['district'] = hits[0][0]['name']
                p['districts'] = [p['district']]
                p['districtResolution'] = 'osm-geometry-district-match' if geometry is not None else 'osm-boundary-point-match'
            else:
                p['district'] = None
                p['districts'] = [f[0]['name'] for f in hits]
                p['districtResolution'] = ('osm-geometry-multi-district' if geometry is not None else 'boundary-ambiguous') if hits else 'outside-subarea-boundaries'
            p['sourceIds'] = list(dict.fromkeys([*p['sourceIds'], BOUNDARY_SOURCE_ID]))
        elif 'district' in claim:
            p['districts'] = claim.get('districts', [p['district']] if p['district'] else [])
            p['districtResolution'] = 'sourced-editorial-group' if p.get('contentRole') == 'editorial-group' else 'official-description'
            p['districtEvidence'] = {'method': p['districtResolution'], 'sourceIds': claim['sourceIds']}
        else:
            # A previous geometry-derived assignment must not survive removal
            # of that geometry candidate as if it were an official claim.
            p['district'] = p['districtOriginal']
            p['districts'] = [p['district']] if p.get('district') else []
            official = p.get('administrativeLocationRaw') in DISTRICTS
            p['districtResolution'] = 'official-source-affiliation' if official else 'prd-candidate-unlocated' if p.get('district') else 'unresolved'
            p['districtEvidence'] = {'method': p['districtResolution'], 'sourceIds': p['sourceIds']}
        if old != p.get('district'):
            changes.append({'id': p['id'], 'name': p['name'], 'from': old, 'to': p.get('district')})
        role = p.get('contentRole', 'route' if p['category'] in {'游览路线', '线性景观'} else 'place')
        required = p['status'] != 'public-map-candidate'
        issues = []
        if not required:
            issues.append('inclusion-and-public-access')
        if not position and role not in {'site-group', 'editorial-group'}:
            issues.append('source-backed-position')
        if not p['districts']:
            issues.append('administrative-district')
        if role not in {'site-group', 'editorial-group'}:
            issues.extend(['real-entrance-and-walking-access', 'site-layout-and-visual-references'])
        if p.get('parentId') and not p.get('curationEvidence'):
            issues.append('parent-relationship-source-review')
        p['catalogReview'] = {
            'scopeStatus': 'required-source-list' if p['status'].startswith(('listed_', 'official_')) else 'required-prd' if required else 'map-candidate-review',
            'role': role,
            'identityStatus': 'source-name-linked-to-osm-object' if position else 'named-source-record',
            'entranceStatus': 'use-components' if role in {'site-group', 'editorial-group'} else 'unverified',
            'locationKind': 'osm-representative-point' if position else 'component-set' if role in {'site-group', 'editorial-group'} else 'unlocated',
            'familyRequirements': ['terrain', 'paths', 'entrances', 'signage', *FAMILY_BY_CATEGORY.get(p['category'], ['site-assembly'])],
            'productionStatus': 'located-awaiting-fidelity-production' if position else 'source-layout-needed',
            'openIssues': issues}
        scope = curation.get('deliveryScope')
        if scope:
            claims = {p.get('district'), p.get('districtCandidate'), p.get('administrativeLocationRaw'),
                      *p.get('districts', []), *[m.get('districtCandidate') for m in p.get('candidateMentions', [])]}
            claims.discard(None)
            claims.discard('长沙市')
            claims.discard('长沙')
            counties = set(scope['excludedAdministrativeAreas'])
            county_only = bool(claims & counties) and not (claims & (set(DISTRICTS) - counties))
            p['productionScope'] = {'scopeId': scope['id'], 'status': 'excluded-county' if county_only else 'urban-outline-review',
                'reason': '县域退出当前交付' if county_only else '按主城连续城区轮廓决定纳入；非六区行政全域自动纳入',
                'localityClaims': sorted(claims)}
            if county_only:
                p['catalogReview']['productionStatus'] = 'outside-current-release'
        p['childIds'] = sorted(q['id'] for q in records if q.get('parentId') == p['id'])
    return changes


def export_csv(path, records):
    with Path(path).open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream)
        fields = list(reader.fieldnames or [])
    fields = list(dict.fromkeys([*fields, *[key for p in records for key in p]]))
    with Path(path).open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for p in records:
            row = {}
            for key in fields:
                value = p.get(key)
                row[key] = '' if value is None else ';'.join(map(str, value)) if isinstance(value, list) else json.dumps(value, ensure_ascii=False, separators=(',', ':')) if isinstance(value, dict) else value
            row.update(lon=(p.get('position') or {}).get('lon', ''), lat=(p.get('position') or {}).get('lat', ''),
                       positionSource=(p.get('position') or {}).get('source', ''))
            writer.writerow(row)


def update_audit_document(catalog):
    path = ROOT / 'build/reports/景点清单核对.md'
    path.parent.mkdir(parents=True,exist_ok=True)
    text = (ROOT/'data/authoring/catalog-audit-template.md').read_text(encoding='utf-8')
    start, end = '<!-- current-catalog:start -->', '<!-- current-catalog:end -->'
    text = re.sub(re.escape(start) + r'.*?' + re.escape(end) + r'\s*', '', text, flags=re.S)
    summary = catalog['sourceCoverage']['catalogReview']
    lines = [start, '## 来源底账与当前城区范围（R43，2026-10-18）', '',
        '**当前交付已按用户要求改为长沙主城连续城区，区县和远郊退出。** 下列全市数量是已取得的来源底账；当前城区的范围、排程、分母与验收由`deliveryScope`及每条`productionScope`决定。城区轮廓已由GHSL 2025长沙单元与连续OSM城市用地共同派生，保留梅溪湖和洋湖等低人口密度公共空间；原件、方法及100米合并阈值见`data/urban-scope-source.json`，几何见`data/urban-boundary.geojson`。按每条`productionScope`分为城区纳入、范围外和待核；不把六区行政全域当城区。', '',
        f"当前范围分类：{summary.get('productionScope', {})}。现有{summary['records']}条来源记录：官方A级基线84条、已核正式4A增量1条、官方乡村博物馆3条、PRD待核67条、地图待核{summary['scopeStatus']['map-candidate-review']}条。原501条逐项保留处置，其中洋湖重复地图对象并入同一OSM实体的正式记录，旧ID留在`mergedCandidateIds`。此为范围调整前的来源底账，当前仅核定城区交付集合。", '',
        f"{summary['located']}条有具名对象位置；{summary['unlocated']}条无点位，其中2条是按组成地点游览的组团/并列条目。{summary['districtSourceChecked']}条有来源支持的行政核定，{summary['districtCandidateAssigned']}条保留PRD候选归属；{summary['multiDistrictRecords']}条按几何或明确组团保留多区县，{summary['unresolvedDistrictRecords']}条行政归属未定。代表点、对象轮廓、正式景区范围和真实入口分别记录，入口均保留逐项核验任务。", '',
        '| 区县 | 当前相关记录 | 有点位 | 官方名单记录 | PRD待核记录 | 地图待核记录 |',
        '| --- | ---: | ---: | ---: | ---: | ---: |']
    for district in DISTRICTS:
        group = [p for p in catalog['records'] if district in p['districts']]
        scope = Counter(p['catalogReview']['scopeStatus'] for p in group)
        lines.append(f"| {district} | {len(group)} | {sum(bool(p.get('position')) for p in group)} | {scope['required-source-list']} | {scope['required-prd']} | {scope['map-candidate-review']} |")
    lines.extend(['', '跨区条目分别进入相关区县，区县列相加会重复计入这些条目。每条记录的身份、层级、入口、制作任务及未决项均在`catalogReview`；完整原记录处置和制作队列见[本批审计](../artifacts/content-foundation-r42/catalog-audit.json)。', '',
        '历史来源重建入口：`python scripts/prepare_project.py --pois-only`使用既有缓存再生成原始来源底账，非当前城区生产命令。`npm run data`已改为只使用现有源缓存、先暂存生成城区数据；`npm run data -- --apply`在检查四核心地面、DEM与高度来源后备份并采用。地图、路网和活动分块共用同一城区几何，构建仅带活动分块。`data/poi-curation.json`保存编辑输入与当前范围；`data/district-boundaries.geojson`由原PBF的九个subarea关系重建。', '',
        '本轮核查的非A级增量来自[湖南省文物局2025年乡村（类）博物馆名单](https://wwj.hunan.gov.cn/wwj/c100322/c100325/202602/t20260225_33921063.html)：附件第3、8、26项。景区组团、古街关系及跨区范围的来源保存在`data/poi-curation.json`与`data/sources.json`；行政代码原始冲突不参与几何归属。', '',
        '以下保留2026-10-14官方名录提取阶段的证据和口径，历史152条等数量对应那个阶段。', end, ''])
    title, rest = text.split('\n', 1)
    path.write_text(title + '\n\n' + '\n'.join(lines) + '\n' + rest.lstrip(), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--extract-boundaries', action='store_true')
    args = parser.parse_args()
    data_dir = ROOT / 'data'
    boundary_path = data_dir / 'district-boundaries.geojson'
    boundaries = extract_districts(data_dir) if args.extract_boundaries or not boundary_path.exists() else load(boundary_path)
    if boundaries['source']['cityBoundarySha256'] != sha256(data_dir / 'raw/changsha-boundary.osm.json'):
        raise ValueError('Cached district boundaries are stale; re-run --extract-boundaries')
    curation = read_curation()
    catalog = load(data_dir / 'pois.json')
    records = catalog['records']
    before = {'records': len(records), 'unlocated': sum(not p.get('position') for p in records),
              'missingDistrict': sum(not p.get('district') for p in records)}
    changes = reconcile_records(records, boundaries, sha256(boundary_path), curation, source_geometries(data_dir, records))
    if curation.get('deliveryScope', {}).get('urbanBoundaryFile'):
        from urban_scope import load_boundary, apply_urban_scope
        urban_path = ROOT / curation['deliveryScope']['urbanBoundaryFile']
        urban_doc, urban_geometry = load_boundary(urban_path)
        apply_urban_scope(records, urban_doc, urban_geometry, sha256(urban_path))
    sources = load(data_dir / 'sources.json')
    existing = {s['id']: s for s in sources['sources']}
    existing.update({s['id']: s for s in curation['sources']})
    if curation.get('deliveryScope', {}).get('urbanBoundaryFile'):
        urban_source = urban_doc['source']
        existing[urban_source['id']] = {**urban_source, 'title': '长沙城区生产轮廓：GHSL 2025 与连续 OSM 城市用地',
            'url': urban_source['documentationURL'], 'derived': 'data/urban-boundary.geojson',
            'derivedSha256': sha256(urban_path)}
    existing[BOUNDARY_SOURCE_ID] = {'id': BOUNDARY_SOURCE_ID, 'title': '长沙市九区县OSM行政边界',
        'url': 'https://download.geofabrik.de/asia/china/hunan.html', 'raw': 'data/raw/hunan-latest.osm.pbf',
        'derived': 'data/district-boundaries.geojson', 'sha256': sha256(boundary_path),
        'pbfSha256': boundaries['source']['actualSha256'], 'license': 'ODbL-1.0',
        'attribution': '© OpenStreetMap contributors / Geofabrik',
        'limits': '按长沙市关系的九个subarea重建，九区县无缺失/重叠地拼合市域；点归属不是景区边界或入口认证；原division_code未经采用。'}
    for p in records:
        missing = set(p['sourceIds']) - set(existing)
        if missing:
            raise ValueError(f"Missing sources for {p['id']}: {missing}")
    sources['sources'] = list(existing.values())
    catalog['counts'].update(records=len(records), coordinatesAssigned=sum(bool(p.get('position')) for p in records),
                             worldPositionsAssigned=sum(bool(p.get('world')) for p in records),
                             officialNonAListRecords=sum(p['status'] == 'official_non_a_listed' for p in records))
    summary = {'reviewedAt': curation['reviewedAt'], 'records': len(records),
        'located': sum(bool(p.get('position')) for p in records), 'unlocated': sum(not p.get('position') for p in records),
        'districtAssigned': sum(bool(p.get('district')) for p in records), 'missingDistrict': sum(not p.get('district') for p in records),
        'districtSourceChecked': sum(p['districtResolution'] in {'osm-boundary-point-match', 'osm-geometry-district-match', 'osm-geometry-multi-district', 'official-description', 'official-source-affiliation'} for p in records),
        'multiDistrictRecords': sum(len(p['districts']) > 1 for p in records),
        'unresolvedDistrictRecords': sum(not p['districts'] for p in records),
        'districtCandidateAssigned': sum(p['districtResolution'] == 'prd-candidate-unlocated' for p in records),
        'byDistrict': {d: sum(d in p.get('districts', []) for p in records) for d in DISTRICTS},
        'roles': dict(Counter(p['catalogReview']['role'] for p in records)),
        'scopeStatus': dict(Counter(p['catalogReview']['scopeStatus'] for p in records)),
        'openIssues': dict(Counter(issue for p in records for issue in p['catalogReview']['openIssues'])),
        'boundaryValidation': boundaries['validation'], 'curationFile': 'data/poi-curation.json',
        'curationSha256': sha256(data_dir / 'poi-curation.json'), 'finalCityCensusFrozen': False}
    if curation.get('deliveryScope'):
        catalog['deliveryScope'] = curation['deliveryScope']
        summary['productionScope'] = dict(Counter(p['productionScope']['status'] for p in records))
    catalog['sourceCoverage']['catalogReview'] = summary
    catalog['sourceCoverage']['geography'].update(matched=summary['located'], unmatched=summary['unlocated'])
    write(data_dir / 'pois.json', catalog)
    export_csv(data_dir / 'pois.csv', records)
    write(data_dir / 'sources.json', sources)
    update_audit_document(catalog)
    print(json.dumps({'before': before, 'after': summary, 'districtChanges': changes}, ensure_ascii=False))


if __name__ == '__main__':
    main()
