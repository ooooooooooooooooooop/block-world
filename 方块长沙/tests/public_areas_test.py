import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / '.python-deps'), str(ROOT / 'scripts')]
from shapely.geometry import Polygon, mapping
from shapely.ops import unary_union
from prepare_data import to_geo
from compile_public_areas import compile_areas


def nodes(points):
    return [[index, *to_geo(x, z)] for index, (x, z) in enumerate(points)]


class PublicAreasTests(unittest.TestCase):
    def test_area_identity_scope_and_safe_level_are_preserved(self):
        square = [(5, 2), (15, 2), (15, 8), (5, 8), (5, 2)]
        ways = [
            {'id': 1, 'tags': {'area': 'yes', 'highway': 'pedestrian', 'surface': 'paving_stones'}, 'nodes': nodes(square)},
            {'id': 2, 'tags': {'area': 'yes', 'highway': 'pedestrian', 'bridge': 'yes'}, 'nodes': nodes(square)},
            {'id': 3, 'tags': {'area': 'yes', 'highway': 'footway', 'access': 'private'}, 'nodes': nodes(square)},
            {'id': 4, 'tags': {'area': 'no', 'highway': 'pedestrian'}, 'nodes': nodes(square)},
            {'id': 5, 'tags': {'area': 'yes', 'highway': 'pedestrian'}, 'nodes': nodes(square[:-1])},
        ]
        boundary = Polygon([to_geo(x, z) for x, z in [(0, 0), (20, 0), (20, 10), (0, 10), (0, 0)]])
        scope = {'features': [{'geometry': mapping(boundary)}]}
        manifest = {'chunkSize': 10, 'chunks': {'0_0': 'x', '1_0': 'y'}}
        result = compile_areas({'ways': ways}, scope, manifest, 'source', 'scope')
        self.assertEqual(result['areaIds'], ['1'])
        self.assertEqual(set(result['chunks']), {'0_0', '1_0'})
        parts = [Polygon(a['polygon'], a.get('holes', [])) for rows in result['chunks'].values() for a in rows]
        self.assertAlmostEqual(unary_union(parts).area, 60, places=2)
        self.assertEqual({x['reason'] for x in result['deferred']}, {'separate-level-needs-physical-section', 'unclosed-source-area'})
        self.assertEqual(result['sourceSha256'], 'source')
        self.assertTrue(all(a['surface'] == 'paving_stones' for rows in result['chunks'].values() for a in rows))
        with_water = compile_areas({'ways': ways}, scope, manifest, 'source', 'scope',
                                   lambda key: [Polygon([(6, 3), (8, 3), (8, 5), (6, 5)])] if key == '0_0' else [])
        wet_parts = [Polygon(a['polygon'], a.get('holes', [])) for rows in with_water['chunks'].values() for a in rows]
        wet_union = unary_union(wet_parts)
        self.assertEqual(wet_union.intersection(Polygon([(6, 3), (8, 3), (8, 5), (6, 5)])).area, 0)
        self.assertGreater(with_water['waterRemovedSquareMetres'], 4)
        self.assertLess(with_water['waterRemovedSquareMetres'], 4.3)


if __name__ == '__main__':
    unittest.main()
