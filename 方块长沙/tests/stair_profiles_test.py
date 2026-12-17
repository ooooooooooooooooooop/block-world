import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from stair_profiles import fit_area_stair_approaches


def case():
    roads = {
        1: {'bridge': True, 'tags': {'area': 'yes', 'highway': 'pedestrian'}, 'sourceNodes': [(4,), (5,)]},
        2: {'bridge': False, 'tags': {'highway': 'steps'}, 'sourceNodes': [(1,), (2,), (3,), (4,)]},
        3: {'bridge': False, 'tags': {'highway': 'footway'}, 'sourceNodes': [(0,), (1,)]},
    }
    p = {'cumulative': [0, 3, 6, 9], 'dem': [10, 10, 10, 10], 'original': [10, 10, 10, 10], 'length': 9}
    return roads, {2: p}, {4: 11.2}


class AreaStairProfilesTest(unittest.TestCase):
    def test_resolves_whole_stair_without_moving_independent_ends(self):
        roads, profiles, heights = case()
        result = fit_area_stair_approaches(roads, profiles, heights, lambda: True)
        self.assertEqual(len(result['applied']), 1)
        self.assertEqual(heights[4], 11.2)
        self.assertNotIn(1, heights)
        self.assertAlmostEqual(heights[2], 10.4)
        self.assertAlmostEqual(heights[3], 10.8)
        self.assertLess(result['applied'][0]['adoptedMaximumGrade'], result['applied'][0]['priorMaximumGrade'])

    def test_shared_interior_and_negative_height_are_not_silently_moved(self):
        roads, profiles, heights = case()
        roads[6] = {'bridge': False, 'tags': {'highway': 'path'}, 'sourceNodes': [(2,), (8,)]}
        self.assertEqual(fit_area_stair_approaches(roads, profiles, heights, lambda: True)['rejected'][0]['reason'], 'interior-source-node-is-shared')
        self.assertEqual(heights, {4: 11.2})
        roads.pop(6)
        heights[4] = 9
        self.assertEqual(fit_area_stair_approaches(roads, profiles, heights, lambda: True)['rejected'][0]['reason'], 'no-positive-height-to-propagate')
        self.assertEqual(heights, {4: 9})

    def test_opposite_source_direction_keeps_the_same_physical_heights(self):
        roads, profiles, heights = case()
        roads[2]['sourceNodes'].reverse()
        result = fit_area_stair_approaches(roads, profiles, heights, lambda: True)
        self.assertEqual(len(result['applied']), 1)
        self.assertAlmostEqual(heights[2], 10.4)
        self.assertAlmostEqual(heights[3], 10.8)
        self.assertNotIn(1, heights)

    def test_zero_length_segment_cannot_hide_a_vertical_jump(self):
        roads, profiles, heights = case()
        profiles[2]['cumulative'] = [0, 3, 3, 9]
        result = fit_area_stair_approaches(roads, profiles, heights, lambda: True)
        self.assertEqual(result['rejected'][0]['reason'], 'zero-length-stair-segment')
        self.assertEqual(heights, {4: 11.2})

    def test_clearance_regression_rolls_back_the_complete_approach(self):
        roads, profiles, heights = case()
        result = fit_area_stair_approaches(roads, profiles, heights, lambda: False)
        self.assertEqual(result['rejected'][0]['reason'], 'would-regress-protected-clearance')
        self.assertEqual(heights, {4: 11.2})


if __name__ == '__main__':
    unittest.main()
