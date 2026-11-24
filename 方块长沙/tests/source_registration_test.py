from pathlib import Path
import sys,json,unittest,copy
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'scripts'),str(ROOT/'.python-deps')]
import numpy as np
from shapely.geometry import LineString,Polygon
from source_registration import load_registration,SourceRegistration


class SourceRegistrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r=load_registration(ROOT/'data/ifs-source-registration.json')

    def test_observed_north_features_and_retained_corners(self):
        for c in self.r.record['correction']['controls']:
            np.testing.assert_allclose(self.r.point(c['map']),c['targetWorld'],atol=1e-9)
        report=self.r.report()
        self.assertLess(report['holdouts'][0]['residualMetres'],.89)
        self.assertLess(report['holdouts'][1]['residualMetres'],1.20)
        self.assertFalse(report['positionAccuracyProven'])
        self.assertTrue(report['dimensionsEstimated'])

    def test_dense_points_do_not_fold_and_far_fields_keep_the_baseline(self):
        q=np.array([[x,y] for x in np.linspace(840,4470,91) for y in np.linspace(1660,3465,51)])
        dx=(self.r.points(q+[.05,0])-self.r.points(q))/.05
        dy=(self.r.points(q+[0,.05])-self.r.points(q))/.05
        self.assertGreater(float((dx[:,0]*dy[:,1]-dx[:,1]*dy[:,0]).min()),.009)
        far=np.array([[-10000,-10000],[10000,10000]])
        np.testing.assert_array_equal(self.r.points(far),self.r.baseline(far))

    def test_long_edges_curve_and_share_exact_node_endpoints(self):
        source=LineString([[1593,1927],[3327,1950]])
        mapped=self.r.geometry(source)
        self.assertGreater(len(mapped.coords),50)
        np.testing.assert_allclose(mapped.coords[0],self.r.point(source.coords[0]),atol=1e-10)
        np.testing.assert_allclose(mapped.coords[-1],self.r.point(source.coords[-1]),atol=1e-10)
        worst=0
        for a,b in zip(source.segmentize(16).coords, list(source.segmentize(16).coords)[1:]):
            mid=(np.array(a)+np.array(b))/2
            worst=max(worst,float(np.linalg.norm(self.r.points([mid])[0]-(self.r.points([a])[0]+self.r.points([b])[0])/2)))
        self.assertLess(worst,.003)

    def test_zero_length_named_contacts_and_empty_shapes_remain_valid(self):
        p=[2740,2588];g=self.r.geometry(LineString([p,p]))
        self.assertEqual(g.length,0)
        self.assertTrue(self.r.geometry(Polygon()).is_empty)

    def test_rings_holes_and_supported_source_versions(self):
        g=Polygon([[1500,1900],[3500,1900],[3500,3000],[1500,3000]],[[[2000,2200],[2300,2200],[2300,2400],[2000,2400]]])
        out=self.r.geometry(g)
        self.assertTrue(out.is_valid)
        self.assertEqual(len(out.interiors),1)
        self.r.assert_version('V20261018010238')
        self.r.assert_source(58,115,'V20261018010238')
        with self.assertRaisesRegex(ValueError,'another source building'):self.r.assert_source(58,116,'V20261018010238')
        with self.assertRaisesRegex(ValueError,'Unreviewed'):self.r.assert_version('unknown-version')

    def test_duplicate_controls_and_invalid_scale_fail(self):
        for mutate in [lambda r:r['correction']['controls'].append(copy.deepcopy(r['correction']['controls'][0])),
                       lambda r:r['correction'].update(radiusSourceUnits=0),
                       lambda r:r.update(maxSourceSegmentUnits=0)]:
            r=copy.deepcopy(self.r.record);mutate(r)
            with self.assertRaises(ValueError):SourceRegistration(r,'fixture')


if __name__=='__main__':unittest.main()
