from pathlib import Path
import sys,copy,unittest,json,math
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'.python-deps'),str(ROOT/'scripts')]
from shapely.geometry import Polygon,LineString,Point,box
from shapely.ops import unary_union
from water_bodies import derive_bank_continuations,chunk_shores,BankedTerrain

def body(key,x0,x1,level=20,tags=None):
    g=box(x0,0,x1,40)
    return {'sourceKey':key,'kind':'river','sourceTags':tags or {},'shapeBasis':{'method':'OSM-mapped-banks'},'geometry':g,'shoreGeometry':g.boundary,
            'surface':{'mode':'flow-profile','points':[[x0,level,20],[x1,level,20]],'basis':{'surveyed':False}}}

def connection(a='way/1',b='way/2',node=12,x=40):return {'connections':[{'nodeId':node,'from':a,'to':b,'xy':[x,20],'afterDeltaMeters':0}]}

class WaterBankRoleTests(unittest.TestCase):
    def test_same_surface_source_partition_is_removed_from_both_consumers(self):
        bodies=[body('way/1',0,40),body('way/2',40,80)];original=copy.deepcopy(bodies)
        report=derive_bank_continuations(bodies,connection());self.assertEqual(len(report['removed']),2)
        for a,b in zip(original,bodies):
            self.assertEqual(a['surface'],b['surface']);self.assertEqual(a['geometry'].wkb,b['geometry'].wkb);self.assertEqual(a['shoreGeometry'].wkb,b['shoreGeometry'].wkb)
            self.assertGreater(b['bankGeometry'].distance(Point(40,20)),19)
            self.assertGreater(sum(LineString(l).length for l in chunk_shores(b,box(-1,-1,81,41),source=True)),sum(LineString(l).length for l in chunk_shores(b,box(-1,-1,81,41))))
        terrain=BankedTerrain(bodies,lambda ix,iz,gx,gz:40,80,9)
        reference=BankedTerrain([body('single',0,80)],lambda ix,iz,gx,gz:40,80,9)
        # The conservative 15 mm exterior guard leaves tiny endpoint stubs;
        # their interpolated effect stays within the existing centimetre field.
        self.assertAlmostEqual(terrain.grid_height(0,0,4,2),reference.grid_height(0,0,4,2),delta=.025,msg='source partition still changes a continuous terrain surface')
        self.assertGreater(terrain.grid_height(0,0,4,2),24.1)

    def test_no_verified_link_keeps_independent_touching_lakes(self):
        bodies=[body('way/1',0,40),body('way/2',40,80)]
        self.assertFalse(derive_bank_continuations(bodies,{'connections':[]})['removed'])
        self.assertTrue(all('bankGeometry' not in b for b in bodies))

    def test_quantized_twins_use_union_interior_and_exclude_outside_source_lines(self):
        a,b=body('way/1',0,40.001),body('way/2',39.999,80)
        # Both copies are interior even when one source line falls a fraction
        # outside the other source's rounded polygon. Outside stray lines must
        # not be reclassified as water continuations.
        a['shoreGeometry']=unary_union([a['shoreGeometry'],LineString([(100,10),(100,30)])])
        derive_bank_continuations([a,b],connection())
        for own,x in [(a,40.001),(b,39.999)]:
            self.assertGreater(own['bankGeometry'].distance(Point(x,20)),19)
        self.assertTrue(a['bankGeometry'].buffer(1e-8).covers(Point(100,20)))

    def test_levels_layers_measurements_and_local_controls_preserve_boundaries(self):
        for change in ['level','layer','unresolved-layer','survey','control']:
            with self.subTest(change=change):
                bodies=[body('way/1',0,40),body('way/2',40,80)];controls=[]
                if change=='level':bodies[1]['surface']['points']=[[40,24,20],[80,24,20]]
                if change=='layer':bodies[1]['sourceTags']['layer']='1'
                if change=='unresolved-layer':bodies[1]['sourceTags']['layer']='unknown'
                if change=='survey':bodies[1]['surface']['basis']['surveyed']=True
                if change=='control':controls=[{'sourceKey':'way/dam','geometry':LineString([(40,0),(40,40)])}]
                report=derive_bank_continuations(bodies,connection(),controls);self.assertFalse(report['removed']);self.assertTrue(report['retained'])

    def test_a_partial_control_only_keeps_its_actual_neighbourhood(self):
        bodies=[body('way/1',0,40),body('way/2',40,80)];control={'sourceKey':'node/weir','geometry':Point(40,20)}
        report=derive_bank_continuations(bodies,connection(),[control]);self.assertTrue(report['removed']);self.assertTrue(report['retained'])
        self.assertTrue(bodies[0]['bankGeometry'].buffer(1e-8).covers(Point(40,20)))
        self.assertGreater(bodies[0]['bankGeometry'].distance(Point(40,10)),2)

    def test_a_three_segment_chain_is_order_independent_and_idempotent(self):
        bodies=[body('way/1',0,40),body('way/2',40,80),body('way/3',80,120)];h=connection();h['connections']+=connection('way/2','way/3',23,80)['connections'];other=copy.deepcopy(bodies)
        r=derive_bank_continuations(bodies,h);reverse=derive_bank_continuations(other[::-1],{'connections':h['connections'][::-1]})
        self.assertEqual(r,reverse);self.assertEqual(r,derive_bank_continuations(bodies,h))
        self.assertEqual([b['bankGeometry'].wkb for b in bodies],[b['bankGeometry'].wkb for b in other])

    def test_outer_shores_islands_and_chunk_edges_stay_open_or_solid_as_defined(self):
        a,b=body('way/1',0,40),body('way/2',40,80);a['geometry']=Polygon([(0,0),(40,0),(40,40),(0,40)],holes=[[(10,10),(20,10),(20,20),(10,20)] ]);a['shoreGeometry']=a['geometry'].boundary
        derive_bank_continuations([a,b],connection());self.assertTrue(a['bankGeometry'].buffer(1e-8).covers(Point(10,15)))
        self.assertTrue(a['bankGeometry'].buffer(1e-8).covers(Point(0,20)))
        for cell in [box(0,0,30,40),box(30,0,80,40)]:
            self.assertFalse(any(all(abs(p[0]-30)<1e-7 for p in line) for line in chunk_shores(a,cell)))

if __name__=='__main__':unittest.main()
