import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.python-deps'))
sys.path.insert(0, str(ROOT / 'scripts'))
from shapely.geometry import Polygon
from building_assets import asset_source, sample_grid_ground
from prepare_data import building_payload, building_height_with_provenance


class BuildingAssetPipelineTests(unittest.TestCase):
    def test_generator_retains_source_semantics_and_canonical_frame(self):
        tags = {'building': 'industrial', 'height': '18', 'min_height': '9',
                'roof:colour': 'blue', 'private:irrelevant': 'omit'}
        height, method, provenance = building_height_with_provenance(tags, 'way', 7)
        canonical = Polygon([(1000, 0), (1050, 0), (1050, 30), (1000, 30)])
        clipped = Polygon([(1000, 0), (1024, 0), (1024, 30), (1000, 30)])
        record = {'id': 7, 'name': None, 'height': height, 'heightSource': method,
                  'heightProvenance': provenance, 'geometry': canonical,
                  'assetSource': asset_source(tags, 'way', 7)}
        result = building_payload(record, clipped, lambda x, z: 60 + x / 100)
        self.assertEqual(result['assetSource']['key'], 'way/7')
        self.assertEqual(result['assetSource']['tags']['min_height'], '9')
        self.assertNotIn('private:irrelevant', result['assetSource']['tags'])
        self.assertEqual(result['sourceFootprint']['polygon'][1], [1050.0, 0.0])
        self.assertEqual(result['baseDatum']['x'], 1025)
        self.assertEqual(result['baseDatum']['elevation'], 70.25)
        self.assertEqual(result['height'], 18)
        self.assertEqual(result['heightProvenance'], provenance)
        same = building_payload(record, canonical)
        self.assertNotIn('sourceFootprint', same)
        with self.assertRaisesRegex(ValueError, 'canonical terrain sampler'):
            building_payload(record, clipped)

    def test_datum_matches_visible_terrain_triangles_in_signed_chunks(self):
        # Non-planar cell: bilinear would give 2.5; visible lower triangle is 0.
        heights = lambda ix, iz, gx, gz: 10 if gx == 1 and gz == 1 else 0
        self.assertEqual(sample_grid_ground(-.75, -.75, 1, 2, heights), 0)
        self.assertEqual(sample_grid_ground(-.25, -.25, 1, 2, heights), 5)
        self.assertIsNone(sample_grid_ground(0, 0, 1, 2, lambda *args: None))

    def test_all_buildings_retain_source_datum_independent_of_bank_processing(self):
        # A low source building can be swallowed if an authored shoreline cut
        # lowers its centre while leaving the uphill wall at source elevation.
        canonical = Polygon([(1000, 0), (1050, 0), (1050, 30), (1000, 30)])
        height, method, provenance = building_height_with_provenance({'building': 'yes'}, 'way', 8)
        record = {'id': 8, 'name': None, 'height': height, 'heightSource': method,
                  'heightProvenance': provenance, 'geometry': canonical}
        source = lambda x, z: 40 + x / 1000
        reference = 'ungraded-source-DEM; estimate, not survey'
        full = building_payload(record, canonical, source, datum_reference=reference)
        clipped = building_payload(record, canonical.intersection(Polygon([(1000, 0), (1024, 0), (1024, 30), (1000, 30)])),
                                   source, datum_reference=reference)
        self.assertEqual(full['baseDatum'], clipped['baseDatum'])
        self.assertEqual(full['baseDatum']['elevation'], 41.025)
        self.assertEqual(full['baseDatum']['reference'], reference)
        self.assertEqual(full['height'], height)
        self.assertEqual(full['heightProvenance'], provenance)


if __name__ == '__main__':
    unittest.main()
