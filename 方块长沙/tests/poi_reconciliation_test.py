"""Boundary, evidence and reproducibility checks for the shared POI pipeline."""
import copy
import csv
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from reconcile_pois import (apply_curation, district_hits, load, read_curation,
                            geometry_district_hits, reconcile_records, sha256,
                            source_geometries, validate_relationships)
from extract_named_pois import target_name_keys
from shapely.geometry import Polygon, shape


class PoiReconciliationTests(unittest.TestCase):
    def test_shared_edge_keeps_both_districts_instead_of_choosing_first(self):
        features = [({'name': 'west'}, Polygon([(0, 0), (1, 0), (1, 1), (0, 1)])),
                    ({'name': 'east'}, Polygon([(1, 0), (2, 0), (2, 1), (1, 1)]))]
        self.assertEqual([p[0]['name'] for p in district_hits({'lon': 1, 'lat': .5}, features)], ['west', 'east'])
        self.assertEqual(district_hits({'lon': 3, 'lat': .5}, features), [])

    def test_extent_can_span_two_districts_even_when_its_point_is_in_one(self):
        features = [({'name': 'west'}, Polygon([(0, 0), (1, 0), (1, 1), (0, 1)])),
                    ({'name': 'east'}, Polygon([(1, 0), (2, 0), (2, 1), (1, 1)]))]
        geometry = Polygon([(.2, .2), (1.2, .2), (1.2, .8), (.2, .8)])
        self.assertEqual(len(district_hits({'lon': .7, 'lat': .5}, features)), 1)
        self.assertEqual([f[0]['name'] for f, ratio in geometry_district_hits(geometry, features)], ['west', 'east'])
        touching = Polygon([(.2, .2), (1, .2), (1, .8), (.2, .8)])
        self.assertEqual(len(geometry_district_hits(touching, features)), 1)

    def test_parent_cycles_and_missing_references_stop_generation(self):
        for records in ([{'id': 'a', 'parentId': 'b'}, {'id': 'b', 'parentId': 'a'}],
                        [{'id': 'a', 'parentId': 'missing'}]):
            with self.assertRaises(ValueError):
                validate_relationships(records)

    def test_removed_geometry_does_not_leave_a_false_official_district(self):
        record = {'id': 'test', 'name': '场所', 'category': 'A级景区', 'status': 'listed_in_official_source',
                  'sourceIds': ['source'], 'district': '开福区', 'districtOriginal': None,
                  'position': None, 'world': None, 'administrativeLocationRaw': '长沙市'}
        reconcile_records([record], {'features': []}, 'hash', {'overrides': [], 'additionalPois': []})
        self.assertIsNone(record['district'])
        self.assertEqual(record['districtResolution'], 'unresolved')

    def test_curation_and_reconciliation_are_idempotent(self):
        data = load(ROOT / 'data/pois.json')
        records = copy.deepcopy(data['records'])
        boundaries = load(ROOT / 'data/district-boundaries.geojson')
        curation = read_curation()
        geometries = source_geometries(ROOT / 'data', records)
        reconcile_records(records, boundaries, sha256(ROOT / 'data/district-boundaries.geojson'), curation, geometries)
        first = copy.deepcopy(records)
        reconcile_records(records, boundaries, sha256(ROOT / 'data/district-boundaries.geojson'), curation, geometries)
        self.assertEqual(first, records)

    def test_real_boundary_provenance_and_every_position_are_consistent(self):
        boundary = load(ROOT / 'data/district-boundaries.geojson')
        self.assertEqual(boundary['validation']['districts'], 9)
        self.assertEqual(boundary['validation']['memberWays'], boundary['validation']['resolvedWays'])
        self.assertLessEqual(boundary['validation']['cityDifferenceRatio'], 1e-10)
        actual_sha = sha256(ROOT / 'data/district-boundaries.geojson')
        features = [(f['properties'], shape(f['geometry'])) for f in boundary['features']]
        records = load(ROOT / 'data/pois.json')['records']
        geometries = source_geometries(ROOT / 'data', records)
        for p in records:
            if not p.get('position'):
                continue
            geometry = geometries.get((p['position'].get('osmType'), p['position'].get('osmId')))
            hits = [f for f, ratio in geometry_district_hits(geometry, features)] if geometry is not None else district_hits(p['position'], features)
            self.assertEqual(p['districts'], [h[0]['name'] for h in hits], p['name'])
            self.assertEqual(p['districtEvidence']['boundarySha256'], actual_sha)
            self.assertEqual(p['catalogReview']['entranceStatus'], 'unverified')

    def test_corrections_do_not_turn_editorial_groups_into_fake_locations(self):
        records = load(ROOT / 'data/pois.json')['records']
        index = {p['id']: p for p in records}
        group = index['cs-prd-edd95303a5']
        self.assertIsNone(group['district'])
        self.assertIsNone(group['world'])
        self.assertEqual(set(group['districts']), {'芙蓉区', '天心区'})
        self.assertIsNone(index['cs-a-2025-0241']['parentId'])
        self.assertIsNone(index['cs-prd-884c9c0cc8']['parentId'])
        self.assertIsNone(index['cs-prd-bd85c0a140']['parentId'])
        self.assertIn('芙蓉区', index['cs-prd-738ac9ea06']['districts'])
        self.assertIsNone(index['cs-a-2025-0006']['world'])
        self.assertEqual(len(index['cs-a-2025-0006']['childIds']), 2)

    def test_official_new_rows_stable_ids_and_alias_inputs_survive_rebuild(self):
        records = load(ROOT / 'data/pois.json')['records']
        index = {p['id']: p for p in records}
        before_ids = set(index)
        apply_curation(records, read_curation())
        self.assertEqual(set(p['id'] for p in records), before_ids)
        for row in (3, 8, 26):
            p = index[f'cs-museum-2025-{row:04d}']
            self.assertEqual(p['sourceEvidence']['attachmentRow'], row)
            self.assertIsNone(p['world'])
        self.assertIn('云麓道宫', target_name_keys(index['cs-prd-d54d76d804']))

    def test_current_delivery_scope_retires_county_production(self):
        catalog = load(ROOT / 'data/pois.json')
        index = {p['id']: p for p in catalog['records']}
        self.assertEqual(catalog['deliveryScope']['excludedAdministrativeAreas'], ['长沙县', '浏阳市', '宁乡市'])
        for pid in ['cs-a-2025-0007', 'cs-a-2025-0029', 'cs-museum-2025-0003']:
            self.assertEqual(index[pid]['productionScope']['status'], 'excluded-county')
        for pid in ['cs-prd-fccc3ef517', 'cs-prd-04272c9c79', 'cs-prd-7e7dbeef49']:
            self.assertNotEqual(index[pid]['productionScope']['status'], 'excluded-county')

    def test_csv_json_all_review_fields_agree_and_sources_exist(self):
        records = load(ROOT / 'data/pois.json')['records']
        sources = {s['id'] for s in load(ROOT / 'data/sources.json')['sources']}
        with (ROOT / 'data/pois.csv').open(encoding='utf-8-sig', newline='') as stream:
            rows = {r['id']: r for r in csv.DictReader(stream)}
        self.assertEqual(set(rows), {p['id'] for p in records})
        for p in records:
            self.assertEqual(json.loads(rows[p['id']]['catalogReview']), p['catalogReview'])
            self.assertEqual(rows[p['id']]['district'], p['district'] or '')
            self.assertTrue(set(p['sourceIds']) <= sources)
            self.assertTrue(p['catalogReview']['familyRequirements'])


if __name__ == '__main__':
    unittest.main()
