import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts'))
from building_assets import sample_grid_ground
from terrain_grading import grade_height, grading_may_affect, make_graded_ground


class FakeTerrain:
    resolution = 65
    source_resolution = 17
    def near_water(self, ix, iz): return ix == -4
    def grid_height(self, ix, iz, gx, gz): return 50 + (ix + gx/64)*2 + (iz + gz/64)*3


class TerrainGradingTests(unittest.TestCase):
    def test_derived_surface_matches_visible_triangles_at_both_resolutions(self):
        fields = json.loads((ROOT/'data/terrain-grading.json').read_text(encoding='utf-8'))['fields']
        def coarse(ix, iz, gx, gz): return 50 + (ix + gx/16)*2 + (iz + gz/16)*3
        ground = make_graded_ground(fields, 1024, FakeTerrain(), coarse)
        # Include the overlap and the blended boundary of two independent
        # reconstruction fields; compare against the triangles play renders.
        for x, z in [(-2864,124),(-3260,116),(-3321,150),(-3072.01,511),(-3071.99,511),(-2100,500),(-1949,-190),(-2200,-225),(-1740,-340),(-5000,800)]:
            ix, iz = math.floor(x/1024), math.floor(z/1024)
            resolution = 65 if ix == -4 else 17
            def runtime_vertex(i, k, gx, gz):
                from building_assets import sample_grid_height
                ratio=(resolution-1)//16
                raw = FakeTerrain().grid_height(i,k,gx,gz) if resolution == 65 else coarse(i,k,gx,gz)
                def delta(a,b):
                    source=FakeTerrain().grid_height(i,k,a*ratio,b*ratio) if resolution==65 else coarse(i,k,a,b)
                    return grade_height(fields,(i+a/16)*1024,(k+b/16)*1024,source)-source
                return raw+sample_grid_height(gx/ratio,gz/ratio,17,delta)
            expected = sample_grid_ground(x,z,1024,resolution,runtime_vertex)
            self.assertAlmostEqual(ground(x,z), expected, places=8, msg=str((x,z)))

    def test_wuyi_centre_and_outside_retain_estimated_and_source_heights(self):
        fields = json.loads((ROOT/'data/terrain-grading.json').read_text(encoding='utf-8'))['fields']
        self.assertAlmostEqual(grade_height(fields,-2864,124,73.31),62.5)
        self.assertEqual(grade_height(fields,-3320,124,73.31),73.31)
        self.assertTrue(fields[0]['estimated'])
        self.assertTrue(grading_may_affect(fields,-3340,124,64), 'A source triangle can extend beyond the field boundary')
        self.assertFalse(grading_may_affect(fields,-3385,124,64))


if __name__ == '__main__': unittest.main()
