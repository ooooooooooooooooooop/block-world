import sys, math, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'.python-deps'),str(ROOT/'scripts')]
from shapely.geometry import box
from water_bodies import BankedTerrain
from building_assets import sample_grid_ground
from prepare_project import validate_terrain_grids

class TerrainRefinementTests(unittest.TestCase):
    size,source_res,fine_res=128,5,17
    def base(self,ix,iz,gx,gz):
        x,z=ix*4+gx,iz*4+gz
        return 29+x*x*.01+z*.3
    def bank(self,bodies=()):
        return BankedTerrain(bodies,self.base,self.size,self.fine_res,source_resolution=self.source_res)
    def lake(self):
        p=box(40,40,80,80)
        return {'kind':'lake','surface':{'mode':'level','level':20},'geometry':p,'shoreGeometry':p.boundary}

    def test_refining_source_triangles_does_not_create_new_dem_features(self):
        bank=self.bank()
        for x,z in [(-117.2,-13.7),(3.6,7.8),(123.1,114.9),(320.3,31.1),(128,128)]:
            expected=sample_grid_ground(x,z,self.size,self.source_res,self.base)
            actual=sample_grid_ground(x,z,self.size,self.fine_res,bank.grid_height)
            self.assertAlmostEqual(actual,expected,places=9)
        exported=bank.export_terrain(0,0)
        self.assertEqual(exported['resolution'],5)
        self.assertEqual(exported['heights'],[self.base(0,0,x,z) for z in range(5) for x in range(5)])

    def test_mixed_coarse_fine_chunk_edges_are_identical_as_linear_surfaces(self):
        bank=self.bank([self.lake()])
        terrains={f'{ix}_0':bank.export_terrain(ix,0) for ix in range(4)}
        self.assertEqual(terrains['2_0']['resolution'],17)
        self.assertEqual(terrains['3_0']['resolution'],5)
        validate_terrain_grids(terrains,[5,17],self.size)
        grid=lambda ix,iz,x,z:terrains[f'{ix}_{iz}']['heights'][z*terrains[f'{ix}_{iz}']['resolution']+x]
        resolution=lambda ix,iz:terrains[f'{ix}_{iz}']['resolution']
        for x,z in [(300,31.3),(384,27.1),(420,63.7)]:
            self.assertAlmostEqual(sample_grid_ground(x,z,self.size,resolution,grid),
                                   sample_grid_ground(x,z,self.size,self.source_res,self.base),places=5)

    def test_refinement_localizes_the_shore_cut_and_preserves_the_bank_limit(self):
        p=box(40,40,80,80)
        body={'kind':'lake','surface':{'mode':'level','level':20},'geometry':p,'shoreGeometry':p.boundary}
        source=lambda *args:29
        coarse=BankedTerrain([body],source,128,5)
        fine=BankedTerrain([body],source,128,17,source_resolution=5)
        g=lambda b,x,z:sample_grid_ground(x,z,128,b.resolution,b.grid_height)
        for x,z in [(40,52),(60,40),(80,71),(55,80)]:
            self.assertGreaterEqual(g(fine,x,z),20.1-1e-7)
            self.assertLessEqual(g(fine,x,z),21+1e-7)
        self.assertGreater(g(fine,105,60),g(coarse,105,60))
        self.assertAlmostEqual(g(fine,120,120),29,places=6)

    def test_a_refined_lone_chunk_keeps_its_own_far_edge_samples(self):
        source=lambda ix,iz,x,z:30+x*.1+z*.2 if (ix,iz)==(0,0) else None
        bank=BankedTerrain([],source,128,17,source_resolution=5)
        h=bank.chunk(0,0)
        self.assertEqual(len(h),17*17)
        self.assertAlmostEqual(h[-1],31.2,places=6)
        self.assertIsNone(bank.chunk(1,0))

    def test_adoption_guard_rejects_truncated_nan_and_mismatched_seams(self):
        bank=self.bank([self.lake()]);a=bank.export_terrain(2,0);b=bank.export_terrain(3,0)
        for bad in [{**a,'heights':a['heights'][:-1]},{**a,'heights':[float('nan')]*len(a['heights'])}]:
            with self.assertRaisesRegex(ValueError,'Invalid terrain'):
                validate_terrain_grids({'2_0':bad},[5,17],128)
        corrupted={**b,'heights':list(b['heights'])};corrupted['heights'][0]+=.1
        with self.assertRaisesRegex(ValueError,'seam mismatch'):
            validate_terrain_grids({'2_0':a,'3_0':corrupted},[5,17],128)
        with self.assertRaisesRegex(ValueError,'aligned subdivision'):
            BankedTerrain([],self.base,128,16,source_resolution=5)

if __name__=='__main__':unittest.main()
