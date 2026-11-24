import sys
import json
from pathlib import Path
import unittest
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'.python-deps'), str(ROOT/'scripts')]
from shapely.geometry import Polygon, LineString, Point, GeometryCollection, box
from shapely import set_precision
from shapely.ops import unary_union
from prepare_data import polygon_payload, to_world
from water_bodies import is_open_water, mapped_envelope, unmapped_channel, canonical_bank_lines, channel_ground_cuts, chunk_ground_cuts, exclude_open_water, make_surface, surface_height, chunk_shores, decreasing_fit, validate_water_mask_payload, BankedTerrain, bank_height, bank_limits, BANK_FREEBOARD, BANK_MAX_GRADE_WIDTH
from building_assets import sample_grid_ground


class WaterBodiesTests(unittest.TestCase):
    def body(self, polygon, kind='lake'):
        return {'sourceKey':'relation/1', 'name':'source name', 'kind':kind,
                'geometry':polygon, 'shoreGeometry':polygon.boundary}

    def test_waterlogged_land_is_not_an_open_water_claim(self):
        self.assertFalse(is_open_water({'natural':'wetland'}))
        self.assertTrue(is_open_water({'natural':'water','water':'pond'}))
        self.assertTrue(is_open_water({'waterway':'riverbank'}))

    def test_level_lake_does_not_follow_an_interior_dem_hill(self):
        body = self.body(box(0,0,128,128))
        surface = make_surface(body, [], lambda x,z: 55 if 20<x<110 and 20<z<110 else 30, lambda x,z: 30)
        self.assertEqual(surface['level'],29.9)
        self.assertEqual(surface['basis']['rawInteriorRange'],[30,55])
        self.assertFalse(surface['basis']['surveyed'])
        self.assertEqual(surface_height(surface,64,64),surface_height(surface,0,0))

    def test_directed_river_has_one_cross_section_level_and_a_downhill_profile(self):
        body = self.body(box(0,-15,1024,15),'river')
        rows=[{'sourceKey':'way/4','name':'source name','geometry':LineString([(0,0),(512,0)])},
              {'sourceKey':'way/5','name':'source name','geometry':LineString([(512,0),(1024,0)])}]
        surface=make_surface(body,rows,lambda x,z:100-x*.01,lambda x,z:101-x*.01)
        points=surface['points']
        self.assertEqual(surface['centerlineSourceKeys'],['way/4','way/5'])
        self.assertGreater(points[0][1],points[-1][1])
        self.assertTrue(all(a[1]>=b[1] for a,b in zip(points,points[1:])))
        self.assertEqual(surface_height(surface,530,-12),surface_height(surface,530,12))
        self.assertEqual(decreasing_fit([4,2,3,1]),[4,2.5,2.5,1])

    def test_centerline_buffer_cannot_fill_a_mapped_island(self):
        polygon=Polygon([(0,0),(100,0),(100,100),(0,100)],holes=[[(40,40),(60,40),(60,60),(40,60)]])
        envelope=mapped_envelope([self.body(polygon)])
        buffer=LineString([(0,50),(100,50)]).buffer(5,cap_style='flat')
        self.assertEqual(buffer.difference(envelope).area,0)
        dry=box(0,0,100,100).difference(polygon)
        self.assertEqual(dry.area,400)

    def test_chunk_cut_does_not_create_a_bank_line(self):
        body=self.body(box(0,0,200,100))
        shores=chunk_shores(body,box(0,0,100,100))
        self.assertTrue(shores)
        self.assertFalse(any(all(abs(p[0]-100)<.01 for p in line) for line in shores))

    def test_buffer_never_widens_an_already_mapped_narrow_channel(self):
        line=LineString([(0,50),(100,50)])
        geometry,_=unmapped_channel(line,20,box(-1,48,101,52),box(0,0,100,100))
        self.assertTrue(geometry.is_empty)
        geometry,_=unmapped_channel(LineString([(-30,50),(50,50)]),10,box(0,45,100,55),box(-50,0,100,100))
        self.assertGreater(geometry.area,0)
        self.assertLessEqual(geometry.bounds[2],0)

    def test_derived_shared_cut_edges_survive_serialization_without_requantization(self):
        waters=[set_precision(Polygon([(0,0),(90,0),(36,99)]),.01),set_precision(Polygon([(12,10),(99,5),(80,98)]),.01)]
        mask=unary_union([set_precision(p,0) for p in waters])
        ground=exclude_open_water(set_precision(box(0,0,100,100),.01),mask)
        for p in [ground] if ground.geom_type=='Polygon' else ground.geoms:
            payload=polygon_payload(p,None);reloaded=Polygon(payload['polygon'],payload.get('holes',[]))
            self.assertTrue(reloaded.is_valid)
            self.assertLess(reloaded.intersection(mask).area,1e-9)

    def test_diagonal_channel_banks_use_the_final_water_edges_without_end_caps(self):
        line=LineString([(3.127,7.813),(128.919,247.291),(320.213,491.727)])
        water,shore=unmapped_channel(line,8,Polygon(),box(-100,-100,600,600))
        self.assertGreater(shore.length,line.length*1.98)
        self.assertLess(shore.difference(water.boundary).length,1e-8)
        # Cap midpoint is half a channel width from either genuine bank.
        self.assertGreater(shore.distance(Point(line.coords[0])),3.98)
        self.assertGreater(shore.distance(Point(line.coords[-1])),3.98)
        old=unary_union([line.offset_curve(4),line.offset_curve(-4)]).intersection(water)
        self.assertLess(old.length,shore.length*.8,'fixture must reproduce the deleted-bank defect')

    def test_canonical_banks_keep_holes_and_exclude_production_and_mapped_cuts(self):
        outer=Polygon([(0.003,0.003),(99.997,.003),(99.997,99.997),(.003,99.997)],
                      holes=[[(40.003,40.003),(59.997,40.003),(59.997,59.997),(40.003,59.997)]])
        canonical=set_precision(outer.intersection(box(20,-10,120,110)),.01)
        shore=canonical_bank_lines(canonical,outer.boundary)
        self.assertLess(shore.difference(canonical.boundary).length,1e-8)
        self.assertEqual(shore.intersection(LineString([(20,1),(20,99)])).length,0)
        self.assertAlmostEqual(shore.intersection(canonical.interiors[0]).length,80)
        water,shore=unmapped_channel(LineString([(-30,50),(50,50)]),10,box(0,45,100,55),box(-20,0,100,100))
        self.assertEqual(shore.intersection(LineString([(0,45),(0,55)])).length,0)
        self.assertEqual(shore.intersection(LineString([(-20,45),(-20,55)])).length,0)

    def test_two_real_eastern_channels_keep_complete_banks_after_quantization(self):
        rows=json.loads((ROOT/'data/raw/changsha-world.osm.json').read_text(encoding='utf-8'))['ways']
        selected=[r for r in rows if str(r['id']) in {'395670343','1395459172'}]
        self.assertEqual(len(selected),2)
        for row in selected:
            with self.subTest(source=row['id']):
                line=LineString([to_world(n[1],n[2]) for n in row['nodes']])
                x0,z0,x1,z1=line.bounds
                water,shore=unmapped_channel(line,8,Polygon(),box(x0-100,z0-100,x1+100,z1+100))
                self.assertGreater(shore.length,line.length*1.98)
                self.assertLess(shore.difference(water.boundary).length,1e-8)

    def test_ground_cut_closes_only_exposed_channel_ends_and_never_a_water_join(self):
        bodies=[];boundary=box(0,-100,200,100)
        for line in [LineString([(0,0),(50,0)]),LineString([(50,0),(100,0)])]:
            geometry,shore=unmapped_channel(line,8,Polygon(),boundary)
            bodies.append({'geometry':geometry,'shoreGeometry':shore,'shapeBasis':{'method':'OSM-centerline-buffer-estimate'}})
        before=[b['geometry'].wkb for b in bodies];channel_ground_cuts(bodies,boundary)
        cut=unary_union([b['cutGeometry'] for b in bodies]);water=unary_union([b['geometry'] for b in bodies])
        self.assertEqual([b['geometry'].wkb for b in bodies],before)
        self.assertEqual(cut.intersection(LineString([(50,-4),(50,4)])).length,0)
        self.assertEqual(cut.intersection(LineString([(0,-4),(0,4)])).length,0)
        self.assertAlmostEqual(cut.intersection(LineString([(100,-4),(100,4)])).length,8,delta=1e-6)
        self.assertLess(cut.difference(water.boundary).length,1e-8)
        # Clipping one source across a tile must not create a new vertical face.
        for cell in [box(0,-20,75,20),box(75,-20,150,20)]:
            self.assertFalse(any(all(abs(p[0]-75)<1e-8 for p in line) for b in bodies for line in chunk_ground_cuts(b,cell)))

    def test_bent_join_and_mapped_water_keep_their_internal_connections_open(self):
        boundary=box(-100,-100,200,200);bodies=[]
        for line in [LineString([(0,0),(50,0)]),LineString([(50,0),(75,50)])]:
            geometry,shore=unmapped_channel(line,8,Polygon(),boundary);bodies.append({'geometry':geometry,'shoreGeometry':shore,'shapeBasis':{'method':'OSM-centerline-buffer-estimate'}})
        lake={'geometry':box(70,40,100,80),'shoreGeometry':box(70,40,100,80).boundary,'shapeBasis':{'method':'OSM-area'}};bodies.append(lake)
        channel_ground_cuts(bodies,boundary);water=unary_union([set_precision(b['geometry'],0) for b in bodies])
        self.assertNotIn('cutGeometry',lake)
        for body in bodies[:-1]:
            # Boolean operations can recompute a collinear endpoint a few ULPs
            # away. Check spatial coincidence, not exact line subtraction.
            self.assertTrue(water.boundary.buffer(1e-7).covers(body['cutGeometry']))
            self.assertLess(body['cutGeometry'].intersection(water.buffer(-.001)).length,1e-8)
            self.assertLess(body['cutGeometry'].intersection(body['shoreGeometry'].buffer(1e-6)).length,1e-4)

    def test_zero_area_source_fragments_do_not_erase_the_water_union_boundary(self):
        boundary=box(-100,-100,200,200);geometry,shore=unmapped_channel(LineString([(0,0),(50,0)]),8,Polygon(),boundary)
        bodies=[{'geometry':GeometryCollection([geometry,LineString([(100,100),(120,120)])]),'shoreGeometry':shore,'shapeBasis':{'method':'OSM-centerline-buffer-estimate'}},
                {'geometry':LineString([(130,130),(140,140)]),'shoreGeometry':LineString(),'shapeBasis':{'method':'OSM-centerline-buffer-estimate'}}]
        before=[b['geometry'].wkb for b in bodies];channel_ground_cuts(bodies,boundary)
        self.assertAlmostEqual(bodies[0]['cutGeometry'].length,16,delta=1e-6)
        self.assertTrue(bodies[1]['cutGeometry'].is_empty)
        self.assertEqual([b['geometry'].wkb for b in bodies],before)

    def test_production_guard_rejects_the_serialized_fixed_grid_overlap(self):
        waters=[Polygon([(0,0),(90,0),(36,99)]),Polygon([(12,10),(99,5),(80,98)])]
        mask=unary_union(waters);cell=set_precision(box(0,0,100,100),.01)
        payloads=lambda g:[polygon_payload(p,None) for p in ([g] if g.geom_type=='Polygon' else g.geoms)]
        chunk={'ix':0,'iz':0,'terrain':{'size':100},'water':[polygon_payload(p,None) for p in waters],
               'dryGround':payloads(cell.difference(mask)),'landuse':[]}
        with self.assertRaisesRegex(ValueError,'partition'):
            validate_water_mask_payload(chunk)
        chunk['dryGround']=payloads(exclude_open_water(cell,mask))
        validate_water_mask_payload(chunk)


class GroundCoverTests(unittest.TestCase):
    def test_runs_round_trip_and_split_long_runs(self):
        import numpy as np
        from ground_cover import encode_runs, decode_runs
        layers = np.array([4]*600 + [1]*3 + [0]*1, np.uint8)
        self.assertTrue((decode_runs(encode_runs(layers), layers.size) == layers).all())
        with self.assertRaises(ValueError):
            decode_runs(encode_runs(layers), layers.size + 1)

    def test_trees_only_on_tree_cells_clear_of_blocked_geometry_and_repeatable(self):
        import numpy as np
        from ground_cover import tree_points, CELL
        size, n = 256, 256 // CELL
        layers = np.full(n*n, 4, np.uint8)
        layers[:n*n//2] = 1  # southern half (z < 128) is tree cover
        road = LineString([(0, 60), (256, 60)]).buffer(6)
        trees = tree_points(layers, 0, 0, size, [road])
        self.assertEqual(trees, tree_points(layers, 0, 0, size, [road]))
        self.assertGreater(len(trees), 40)
        for x, z, scale, shade in zip(*[iter(trees)]*4):
            self.assertLess(z / 10, 128 + 1e-9)
            self.assertGreaterEqual(abs(z / 10 - 60), 6 - .05)  # decimetre rounding
            self.assertTrue(80 <= scale <= 135 and 0 <= shade <= 2)
        self.assertEqual(tree_points(np.full(n*n, 4, np.uint8), 0, 0, size), [])


class BankTerrainTests(unittest.TestCase):
    # 2x2 chunks of 4x4 cells (32 m) on a 128 m chunk; a 40 m square lake in chunk 0_0.
    SIZE, RES = 128, 5

    def terrain(self, dem):
        lake = box(40, 40, 80, 80)
        body = {'kind': 'lake', 'surface': {'mode': 'level', 'level': 20.0}, 'geometry': lake, 'shoreGeometry': lake.boundary}
        return BankedTerrain([body], lambda ix, iz, gx, gz: dem((ix*(self.RES-1)+gx)*32, (iz*(self.RES-1)+gz)*32), self.SIZE, self.RES)

    def ground(self, banked, x, z):
        return sample_grid_ground(x, z, self.SIZE, self.RES, banked.grid_height)

    def test_high_dem_bank_is_cut_to_a_low_lip_on_every_shore_triangle(self):
        banked = self.terrain(lambda x, z: 29.0)
        for x, z in [(40, 52), (60, 40), (80, 71), (55, 80), (40, 40)]:
            lip = self.ground(banked, x, z) - 20.0
            self.assertGreaterEqual(lip, BANK_FREEBOARD - 1e-9)
            self.assertLessEqual(lip, 1.0 + 1e-9)
        self.assertAlmostEqual(self.ground(banked, 250, 250), 29.0)

    def test_low_dem_shore_is_filled_above_the_water_surface(self):
        banked = self.terrain(lambda x, z: 17.0)
        for x, z in [(40, 52), (80, 71)]:
            self.assertAlmostEqual(self.ground(banked, x, z), 20.0 + BANK_FREEBOARD, places=6)

    def test_consistent_bank_and_far_terrain_keep_source_dem(self):
        banked = self.terrain(lambda x, z: 20.6)
        self.assertEqual(banked.adjusted_points, 0)
        self.assertEqual(banked.chunk(0, 0), [20.6]*25)

    def test_grade_eases_back_to_dem_without_a_step(self):
        self.assertEqual(bank_height(30.0, [bank_limits(20.0, 'lake')], 0.0, 0.0), 21.0)
        heights = [bank_height(30.0, [bank_limits(20.0, 'lake')], d, 0.0) for d in range(0, 40)]
        self.assertTrue(all(a <= b + 1e-9 for a, b in zip(heights, heights[1:])))
        self.assertEqual(heights[-1], 30.0)
        self.assertEqual(bank_height(300.0, [bank_limits(20.0, 'lake')], BANK_MAX_GRADE_WIDTH, 0.0), 300.0)

    def test_chunk_edge_vertices_agree_and_missing_neighbours_do_not_drop_a_chunk(self):
        banked = self.terrain(lambda x, z: 25.0 + x*.01)
        a, b = banked.chunk(0, 0), banked.chunk(1, 0)
        self.assertEqual([a[gz*self.RES+self.RES-1] for gz in range(self.RES)], [b[gz*self.RES] for gz in range(self.RES)])
        lone = BankedTerrain([], lambda ix, iz, gx, gz: 5.0 if (ix, iz) == (3, 3) else None, self.SIZE, self.RES)
        self.assertEqual(lone.chunk(3, 3), [5.0]*25)
        self.assertIsNone(lone.chunk(4, 3))

    def test_adjusted_chunks_are_cached_under_their_grid_key(self):
        banked = self.terrain(lambda x, z: 29.0)
        first = banked.chunk(0, 0)
        self.assertGreater(banked.adjusted_points, 0)
        self.assertIs(banked.chunk(0, 0), first)
        self.assertEqual(set(banked.cache), {(0, 0)})

    def test_bank_line_without_produced_water_does_not_reshape_ground(self):
        # Source bank on the production edge; the water itself was clipped away.
        outside = {'kind': 'river', 'surface': {'mode': 'level', 'level': 5.0},
                   'geometry': box(200, 0, 210, 10), 'shoreGeometry': LineString([(40, 0), (40, 128)])}
        banked = BankedTerrain([outside], lambda ix, iz, gx, gz: 30.0, self.SIZE, self.RES)
        self.assertEqual(banked.chunk(0, 0), [30.0]*25)
        self.assertEqual(banked.adjusted_points, 0)


if __name__=='__main__':unittest.main()
