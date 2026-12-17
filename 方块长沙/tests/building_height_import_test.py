import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / '.python-deps'), str(ROOT / 'scripts')]
from shapely.geometry import Polygon
from import_building_heights import footprint_iou, estimate_rejection, read_height_subset


class HeightEvidenceImportTests(unittest.TestCase):
    def source(self, method='default-estimate', tags=None):
        return {'heightSource': method, 'assetSource': {'tags': tags or {'building': 'yes'}}}

    def test_same_id_but_different_footprint_is_rejected(self):
        a = Polygon([(0, 0), (10, 0), (10, 10), (0, 10)])
        b = Polygon([(3, 0), (13, 0), (13, 10), (3, 10)])
        self.assertIsNotNone(estimate_rejection(self.source(), {'height': 20, 'var': 4}, footprint_iou(a, b)))
        self.assertIsNone(estimate_rejection(self.source(), {'height': 20, 'var': 4}, footprint_iou(a, a)))

    def test_existing_claims_and_assembled_volumes_are_retained(self):
        for method in ('height-tag', 'levels-estimate', 'unknown-preserved'):
            self.assertEqual(estimate_rejection(self.source(method), {'height': 20, 'var': 4}, 1),
                             'retain-existing-height-or-level-claim')
        self.assertIsNotNone(estimate_rejection(self.source(), {'height': 20, 'var': 4}, 1, structured=True))

    def test_missing_nodata_and_high_uncertainty_do_not_become_default_facts(self):
        for estimate in (None, {'height': None, 'var': 0}, {'height': .03, 'var': 0},
                         {'height': 20, 'var': None}, {'height': 20, 'var': -2},
                         {'height': 20, 'var': 10000}):
            self.assertIsNotNone(estimate_rejection(self.source(), estimate, 1))

    def test_stream_reader_crosses_blocks_and_selects_only_requested_osm_identity(self):
        # Research artifacts live outside the game directory; the parser only
        # needs an isolated temporary file, not a particular project folder.
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'heights.json'
            # Place the requested record across the reader's 8 MiB boundary.
            padding = ' ' * ((8 << 20) - 15)
            path.write_text('{' + padding + '"osm17CHN":{"height":24.5,"var":4},'
                            '"osm18CHN":{"height":3,"var":1},"ours17CHN":{"height":99,"var":1}}', encoding='utf-8')
            values, count = read_height_subset(path, {'osm17CHN'})
            self.assertEqual(values, {'osm17CHN': {'height': 24.5, 'var': 4}})
            self.assertEqual(count, 2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
