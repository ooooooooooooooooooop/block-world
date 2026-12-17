import sys, unittest, subprocess
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT/'scripts'), str(ROOT/'.python-deps')]
from shapely.geometry import box, LineString, GeometryCollection
from shapely.affinity import rotate, scale, translate
from indoor_boundaries import exposed_void_edges


class IndoorBoundaryTests(unittest.TestCase):
    def assembly(self, half_width=1.4):
        void = box(-5,-5,5,5)
        support = box(-10,-10,10,10).difference(void).union(box(-9,-half_width,9,half_width))
        return void, support, GeometryCollection()

    def test_bridge_has_clear_crossing_and_guarded_sides(self):
        void, support, access = self.assembly()
        edges = exposed_void_edges(void,support,access)
        self.assertAlmostEqual(edges.length,54.4,places=6)
        self.assertTrue(edges.intersection(LineString([(-9,0),(9,0)]).buffer(.5)).is_empty)
        for z in [-1.4,1.4]:
            self.assertAlmostEqual(edges.intersection(LineString([(-5,z),(5,z)])).length,10,places=6)

    def test_unchanged_void_preserves_all_existing_drop_edges(self):
        void=box(-5,-5,5,5); support=box(-10,-10,10,10).difference(void)
        self.assertTrue(exposed_void_edges(void,support,GeometryCollection()).equals(void.boundary))

    def test_one_width_update_moves_both_side_guards_without_editing_source(self):
        void,a,access=self.assembly(1);_,b,_=self.assembly(2);snapshot=void.wkb
        first=exposed_void_edges(void,a,access); second=exposed_void_edges(void,b,access)
        self.assertEqual(void.wkb,snapshot)
        self.assertAlmostEqual(second.distance(LineString([(-4,0),(4,0)])),2,places=7)
        self.assertAlmostEqual(first.distance(LineString([(-4,0),(4,0)])),1,places=7)

    def test_rotated_mirrored_and_rebased_assemblies_keep_same_interface(self):
        v,s,a=self.assembly();expected=exposed_void_edges(v,s,a)
        for mirror in [-1,1]:
            for angle in [0,37,90]:
                transform=lambda g:translate(rotate(scale(g,xfact=mirror,yfact=1,origin=(0,0)),angle,origin=(0,0)),1024,-2048)
                actual=exposed_void_edges(transform(v),transform(s),transform(a))
                self.assertLess(actual.hausdorff_distance(transform(expected)),1e-8)
                self.assertAlmostEqual(actual.length,expected.length,places=6)

    def test_stair_landing_openings_are_shared_by_the_boundary(self):
        v,s,_=self.assembly();access=box(-1,1,1,2)
        edges=exposed_void_edges(v,s,access)
        self.assertTrue(edges.intersection(access.buffer(-.00001)).is_empty)
        self.assertAlmostEqual(edges.length,52.4,places=6)

    def test_unsupported_void_boundaries_do_not_get_floating_guards(self):
        v=box(-5,-5,5,5);remote=box(10,10,12,12)
        self.assertTrue(exposed_void_edges(v,remote,GeometryCollection()).is_empty)
        self.assertTrue(exposed_void_edges(GeometryCollection(),remote,GeometryCollection()).is_empty)
        self.assertTrue(exposed_void_edges(v,box(-6,-6,6,6),GeometryCollection()).is_empty)
        with self.assertRaises(ValueError):exposed_void_edges(v,remote,GeometryCollection(),contact_precision=0)

    def test_compiler_requires_explicit_current_assembly_instead_of_legacy_default(self):
        p=ROOT/'src/wuyi-circulation-plan.mjs';before=p.read_bytes()
        result=subprocess.run([sys.executable,str(ROOT/'scripts/reconstruct_ifs_circulation.py')],capture_output=True,text=True)
        self.assertEqual(result.returncode,2)
        self.assertIn('--input',result.stderr)
        self.assertEqual(p.read_bytes(),before)


if __name__=='__main__':unittest.main()
