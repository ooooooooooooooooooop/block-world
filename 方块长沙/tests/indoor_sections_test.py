import sys,math,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
sys.path[:0]=[str(ROOT/'scripts'),str(ROOT/'.python-deps')]
from shapely.geometry import box,Point,Polygon
from shapely.affinity import rotate,scale,translate
from indoor_sections import compile_floor_section,compile_volume_stages,stepped_profile,flight_height,flight_footprint,compose_public_floor
from indoor_boundaries import exposed_void_edges


class IndoorSectionTests(unittest.TestCase):
    def test_terminal_slab_is_reserved_at_named_top_including_a_single_room(self):
        for labels in [['ground'], ['ground','upper'], ['L1','L2','L3','L4']]:
            stages=compile_volume_stages(labels,'roof',terminal_kind='closed',entry_height=3.4)
            self.assertEqual(stages[-1]['id'],'roofSlab')
            self.assertEqual(stages[-2]['to'],stages[-1]['from'])
            self.assertEqual(stages[-1]['from'],{'id':'roof','offset':-.22})
            for before,after in zip(stages,stages[1:]):
                self.assertEqual(before['to'],after['from'])

    def test_open_terrace_termination_is_explicit_and_invalid_dimensions_are_rejected(self):
        stages=compile_volume_stages(['court'],'terrace',terminal_kind='open',slab_thickness=.35)
        self.assertEqual(stages[-1]['to'],{'id':'terrace','offset':0})
        self.assertNotIn('terraceSlab',[s['id'] for s in stages])
        for args in [dict(terminal_kind='guess'),dict(terminal_kind='closed',slab_thickness=0),dict(terminal_kind='closed',entry_height=.05)]:
            with self.assertRaises(ValueError):compile_volume_stages(['court'],'terrace',**args)
        with self.assertRaises(ValueError):compile_volume_stages(['court'],'court',terminal_kind='closed')

    def test_finished_upper_floor_is_bounded_by_host_even_without_an_incoming_flight(self):
        public=box(-3,-3,13,13);host=box(0,0,10,10)
        for angle in [0,37,-91]:
            transform=lambda g:translate(rotate(g,angle,origin=(0,0)),-2600,400)
            result=compile_floor_section('upper',transform(public),transform(public),Polygon(),Polygon(),transform(host),[],{'upper':6.6})
            self.assertLess(result['support'].difference(transform(host)).area,1e-8)
            self.assertAlmostEqual(result['support'].area,host.area)

    def test_ground_approach_requires_its_own_explicit_support_extent(self):
        public=box(-3,-3,13,13);host=box(0,0,10,10);approach=box(-2,0,10,10)
        result=compile_floor_section('ground',public,public,Polygon(),Polygon(),host,[],{'ground':0},support_extent=approach)
        self.assertTrue(result['support'].equals(approach))
        self.assertTrue(result['support'].covers(Point(-1,5)))
        self.assertFalse(result['support'].covers(Point(-2.5,5)))

    def test_authored_approaches_cannot_reintroduce_a_source_tenant(self):
        ground=box(0,0,20,20);lease=box(8,8,12,12);approach=box(0,9,20,11)
        public=compose_public_floor(ground.difference(lease),[approach],lease)
        self.assertEqual(public.intersection(lease).area,0)
        self.assertAlmostEqual(public.area,384)
        self.assertTrue(public.covers(Point(6,10)))
        empty=box(3,3,6,6);owners=lease.union(empty)
        for angle in [0,37,-91]:
            transform=lambda g:translate(rotate(g,angle,origin=(0,0)),xoff=-3000,yoff=400)
            result=compose_public_floor(transform(ground),[transform(approach)],transform(owners))
            self.assertLess(result.intersection(transform(owners)).area,1e-8)
            self.assertAlmostEqual(result.area,ground.difference(owners).area)

    def setUp(self):
        self.stair={'id':'flight','from':{'x':0,'z':0,'level':'street'},'to':{'x':20,'z':0,'level':'upper'},'width':2.8,'landingLength':1.4,'maxRiser':.18}
        self.levels={'street':0,'middle':6,'upper':12}
        self.floor=box(-5,-10,25,10)

    def section(self,level='upper',**kwargs):
        return compile_floor_section(level,self.floor,self.floor,kwargs.pop('blocked',Polygon()),kwargs.pop('voids',Polygon()),self.floor,[self.stair],self.levels,**kwargs)

    def test_upper_source_floor_remains_above_a_low_flight_with_real_clearance(self):
        s=self.section();self.assertTrue(s['recovery'].covers(Point(2,0)));self.assertFalse(s['support'].covers(Point(18,0)))
        self.assertTrue(s['bindings']);self.assertTrue(all(b['referenceClearance']>=2.4 for b in s['bindings']))

    def test_intermediate_floor_can_be_above_low_and_below_high_flight(self):
        s=self.section('middle');self.assertEqual({b['relationship'] for b in s['bindings']},{'floor-above-flight','floor-below-flight'})
        self.assertFalse(s['support'].covers(Point(10,0)))

    def test_private_space_and_official_void_never_gain_a_recovered_floor(self):
        s=self.section(blocked=box(1,-2,3,2),voids=box(3.5,-2,4.5,2))
        self.assertFalse(s['recovery'].covers(Point(2,0)));self.assertFalse(s['recovery'].covers(Point(4,0)))

    def test_clearance_is_one_shared_parameter_for_every_level(self):
        for level in ['middle','upper']:
            a,b=self.section(level),self.section(level,clearance=3)
            self.assertLess(b['recovery'].area,a['recovery'].area)
            self.assertTrue(all(p['referenceClearance']>=3 for p in b['bindings']))

    def test_ground_level_empty_incoming_is_exactly_preserved(self):
        s=self.section('street');self.assertTrue(s['support'].equals_exact(self.floor,0));self.assertEqual(s['recovery'].area,0)

    def test_new_exposed_hole_edges_are_guardable_without_closing_recovered_floor(self):
        s=self.section();edges=exposed_void_edges(s['void'],s['support'],Polygon())
        self.assertGreater(edges.length,0);self.assertTrue(edges.intersection(Point(2,0).buffer(.525)).is_empty)

    def test_rotation_mirror_and_origin_change_keep_the_same_section(self):
        expected=self.section();snapshot=str(self.stair)
        for mirror in [-1,1]:
            for angle in [0,37]:
                transform=lambda g:translate(rotate(scale(g,xfact=mirror,origin=(0,0)),angle,origin=(0,0)),1024,-2048)
                a,b=transform(Point(0,0)),transform(Point(20,0));stair={**self.stair,'from':{**self.stair['from'],'x':a.x,'z':a.y},'to':{**self.stair['to'],'x':b.x,'z':b.y}}
                floor=transform(self.floor);actual=compile_floor_section('upper',floor,floor,Polygon(),Polygon(),floor,[stair],self.levels)
                self.assertLess(actual['recovery'].hausdorff_distance(transform(expected['recovery'])),.004)
                self.assertTrue(all(p['referenceClearance']>=2.4 for p in actual['bindings']))
        self.assertEqual(str(self.stair),snapshot)

    def test_oblique_landing_join_is_exactly_preserved_outside_recovery(self):
        stair={**self.stair,'from':{'x':.123456,'z':.987654,'level':'street'},'to':{'x':20.123789,'z':1.246851,'level':'upper'}}
        section=compile_floor_section('upper',self.floor,self.floor,Polygon(),Polygon(),self.floor,[stair],self.levels)
        original=self.floor.difference(flight_footprint(stair,stepped_profile(stair,self.levels)))
        changed=original.symmetric_difference(section['support']).difference(section['recovery'].buffer(.002))
        self.assertLess(changed.area,1e-9)

    def test_invalid_flight_and_dimensions_are_explicit(self):
        with self.assertRaises(ValueError):self.section(clearance=0)
        with self.assertRaises(ValueError):stepped_profile({**self.stair,'width':0},self.levels)

    def test_recovered_floor_crosses_oblique_shaft_edge_without_a_grid_slit(self):
        for angle in [17,37,-91]:
            transform=lambda g:translate(rotate(g,angle,origin=(0,0)),-2600.123456,450.987654)
            a,b=transform(Point(0,0)),transform(Point(20,0))
            stair={**self.stair,'from':{**self.stair['from'],'x':a.x,'z':a.y},'to':{**self.stair['to'],'x':b.x,'z':b.y}}
            floor=transform(self.floor)
            section=compile_floor_section('upper',floor,floor,Polygon(),Polygon(),floor,[stair],self.levels)
            body=transform(Point(2,1.5).buffer(.525))
            self.assertLess(body.difference(section['support']).area,1e-8)


    def test_authorized_public_contact_restores_only_its_facility_overlap_above_low_flight(self):
        hole=box(1,-2,3,2);contact=box(1.2,-.6,2.8,.6);ground=self.floor.difference(hole)
        old=compile_floor_section('upper',self.floor,ground,hole,hole,self.floor,[self.stair],self.levels)
        new=compile_floor_section('upper',self.floor,ground,hole,hole,self.floor,[self.stair],self.levels,
                                  public_access=contact,facility_overlays=hole)
        self.assertFalse(old['support'].covers(Point(2,0)))
        self.assertTrue(new['support'].covers(Point(2,0)))
        self.assertLess(new['support'].difference(old['support']).symmetric_difference(contact).area,1e-8)
        self.assertFalse(new['support'].covers(Point(2,1)))
        self.assertTrue(all(b['referenceClearance']>=2.4 for b in new['bindings']))

    def test_public_contact_needs_actual_public_space_and_does_not_override_hard_rooms(self):
        hole=box(1,-2,3,2);contact=box(1.2,-.6,2.8,.6);ground=self.floor.difference(hole)
        for public,facilities in [(self.floor,Polygon()),(ground,hole)]:
            s=compile_floor_section('upper',public,ground,hole,hole,self.floor,[self.stair],self.levels,
                                    public_access=contact,facility_overlays=facilities)
            self.assertFalse(s['support'].covers(Point(2,0)))

    def test_source_contact_never_recovers_a_floor_without_required_headroom(self):
        hole=box(17,-2,19,2);ground=self.floor.difference(hole)
        s=compile_floor_section('upper',self.floor,ground,hole,hole,self.floor,[self.stair],self.levels,
                                public_access=hole,facility_overlays=hole)
        self.assertFalse(s['support'].covers(Point(18,0)))

    def test_authorized_contact_follows_translated_mirrored_frames_and_compatible_floor_heights(self):
        hole=box(1,-2,3,2);contact=box(1.2,-.6,2.8,.6)
        for mirror,angle,height in [(-1,37,12),(1,-91,14.4)]:
            transform=lambda g:translate(rotate(scale(g,xfact=mirror,origin=(0,0)),angle,origin=(0,0)),-2600.123456,450.987654)
            a,b=transform(Point(0,0)),transform(Point(20,0));stair={**self.stair,'from':{**self.stair['from'],'x':a.x,'z':a.y},'to':{**self.stair['to'],'x':b.x,'z':b.y}}
            floor=transform(self.floor);mask=transform(hole)
            s=compile_floor_section('upper',floor,transform(self.floor.difference(hole)),mask,mask,floor,[stair],{**self.levels,'upper':height},public_access=transform(contact),facility_overlays=mask)
            self.assertTrue(s['support'].covers(transform(Point(2,0))))
            self.assertFalse(s['support'].covers(transform(Point(2,1))))
            self.assertTrue(all(p['referenceClearance']>=2.4 for p in s['bindings']))

if __name__=='__main__':unittest.main()
