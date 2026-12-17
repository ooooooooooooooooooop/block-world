import sys
from pathlib import Path
import unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'.python-deps'),str(ROOT/'scripts')]
from shapely.geometry import LineString
from prepare_data import road_width, road_source_tags, road_ribbon_frames, road_point_windows, road_render_margin

class RoadSourceTests(unittest.TestCase):
    def test_width_preserves_tagged_measures_and_labels_estimates(self):
        self.assertEqual(road_width({'highway':'primary','width':'52','lanes':'10'}),(52,'tag'))
        self.assertEqual(road_width({'highway':'primary','width:carriageway':'8 ft'})[1],'carriageway-tag')
        self.assertAlmostEqual(road_width({'width:carriageway':'8 ft'})[0],2.4384)
        self.assertEqual(road_width({'lanes':'3'})[1],'lanes-estimate')
        self.assertEqual(road_width({'highway':'path','width':'1，5'}),(1.8,'default-estimate'))
        self.assertEqual(road_width({'highway':'steps','lanes':'-2'}),(1.8,'default-estimate'))

    def test_source_keeps_access_sidewalk_and_lane_facts(self):
        tags={'highway':'primary','lanes':'4','sidewalk:left':'no','sidewalk:right':'yes','sidewalk:right:width':'3','cycleway':'lane','width:lanes':'3|3|3|3','access':'yes','name':'source name'}
        kept=road_source_tags(tags)
        self.assertEqual({k:v for k,v in tags.items() if k!='name'},kept)

    def test_full_way_frame_and_station_identical_on_both_sides_of_a_clip(self):
        line=LineString([(1000,24),(1024,24),(1048,48)])
        a,sa=road_ribbon_frames(line,[(1000,0,24),(1024,0,24)])
        b,sb=road_ribbon_frames(line,[(1024,0,24),(1048,0,48)])
        self.assertEqual(a[-1],b[0]);self.assertEqual(sa[-1],sb[0]);self.assertEqual(a[0],[0,1]);self.assertLess(a[-1][0],0)

    def test_closed_way_uses_both_incoming_and_outgoing_directions_at_closure(self):
        line=LineString([(0,0),(10,0),(10,10),(0,10),(0,0)])
        frames,stations=road_ribbon_frames(line,[(x,0,z) for x,z in line.coords])
        self.assertEqual(frames[0],[1,1]);self.assertEqual(frames[0],frames[-1]);self.assertEqual(stations,[0,10,20,30,40])

    def test_tile_context_reuses_original_samples_on_both_sides_of_a_boundary(self):
        points=[(x,0,x/2) for x in range(0,257,8)]
        left=road_point_windows(points,(0,0,128,128),25)
        right=road_point_windows(points,(128,0,256,128),25)
        self.assertLess(left[0][0],right[0][0]);self.assertGreater(left[0][1],right[0][0])
        shared=set(points[slice(*left[0])])&set(points[slice(*right[0])])
        self.assertGreater(len(shared),5)
        self.assertEqual(road_render_margin({'highway':'primary','sidewalk':'right'},8),15)
        self.assertEqual(road_render_margin({'highway':'primary','sidewalk':'separate'},8),10)

if __name__=='__main__':unittest.main()
