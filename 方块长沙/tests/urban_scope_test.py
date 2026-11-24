import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / '.python-deps'), str(ROOT / 'scripts')]
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union
from urban_scope import read, load_boundary, fill_enclosed_spaces, mercator_to_geo, include_verified_scenic_routes


class UrbanScopeTests(unittest.TestCase):
    def test_verified_routes_restore_full_coverage_without_counties(self):
        from prepare_data import way_line
        _, urban = load_boundary(ROOT/'data/urban-boundary.geojson')
        raw=read(ROOT/'data/raw/changsha-world.osm.json')
        config=read(ROOT/'data/scenic-scope.json')
        allowed=unary_union([shape(f['geometry']) for f in read(ROOT/'data/district-boundaries.geojson')['features'] if f['properties']['name'] not in ['长沙县','浏阳市','宁乡市']])
        extended, audit=include_verified_scenic_routes(urban,raw,config,allowed)
        line=way_line(next(w for w in raw['ways'] if w['id']==1382992739))
        self.assertTrue(extended.covers(line))
        self.assertLess(extended.difference(allowed).area,1e-12)
        self.assertEqual(extended.geom_type,'Polygon')
        self.assertGreater(len(audit),1)
        invalid=copy.deepcopy(config);invalid['features'][0]['routes'][0]['nodeIds'].reverse()
        with self.assertRaises(ValueError):include_verified_scenic_routes(urban,raw,invalid,allowed)
        invalid=copy.deepcopy(config);invalid['features'][0]['evidenceSha256']='0'*64
        with self.assertRaises(ValueError):include_verified_scenic_routes(urban,raw,invalid,allowed)
        with self.assertRaises(ValueError):include_verified_scenic_routes(urban,raw,config,Polygon([(0,0),(1,0),(1,1),(0,1)]))

    def test_graph_refresh_propagates_one_native_identity_to_all_authoring_consumers(self):
        import tempfile
        from unittest.mock import patch
        import prepare_project
        with tempfile.TemporaryDirectory(dir=ROOT/'build') as tmp:
            root=Path(tmp);stage=root/'stage';stage.mkdir();author=root/'data/authoring/example';author.mkdir(parents=True)
            old=[123,1.,3.,2.];new=[123,1.002,3.001,2.003]
            (stage/'graph.json').write_text(json.dumps({'nodes':[new]}))
            (stage/'urban-boundary.geojson').write_text('{}')
            layout=author/'layout.json';layout.write_text(json.dumps({'nativeNode':old,'entry':{'street':[1.,2.]}}))
            (author/'resolved-source.json').write_text(json.dumps({'urbanBoundarySha256':'prior'}))
            with patch.object(prepare_project,'ROOT',root):
                updates=prepare_project.native_authoring_updates(stage)
                self.assertEqual(updates[layout]['nativeNode'],new)
                self.assertEqual(updates[layout]['entry']['street'],[new[1],new[3]])
                self.assertEqual(updates[layout]['nativeBindingHistory'][0]['priorNode'],old)
                (stage/'graph.json').write_text(json.dumps({'nodes':[[123,9.,3.,2.]]}))
                with self.assertRaises(ValueError):prepare_project.native_authoring_updates(stage)

    def test_projection_and_enclosed_public_spaces(self):
        self.assertAlmostEqual(mercator_to_geo(0, 0)[0], 0)
        self.assertAlmostEqual(mercator_to_geo(0, 0)[1], 0)
        polygon = Polygon([(0, 0), (5, 0), (5, 5), (0, 5)], [[(1, 1), (2, 1), (2, 2), (1, 2)]])
        self.assertTrue(fill_enclosed_spaces(polygon).covers(Point(1.5, 1.5)))

    def test_live_geometry_preserves_core_and_low_density_urban_public_spaces(self):
        doc, urban = load_boundary(ROOT / 'data/urban-boundary.geojson')
        self.assertTrue(doc['features'][0]['properties']['continuous'])
        catalog = read(ROOT / 'data/pois.json')['records']
        for name in ['五一广场', '橘子洲', '岳麓山', '杜甫江阁', '梅溪湖', '梅溪湖国际文化艺术中心', '谢子龙影像艺术馆', '李自健美术馆']:
            place = next(p for p in catalog if p['name'] == name)
            self.assertTrue(urban.covers(Point(place['position']['lon'], place['position']['lat'])), name)
            self.assertEqual(place['productionScope']['status'], 'included-urban', name)
        counties = unary_union([shape(f['geometry']) for f in read(ROOT / 'data/district-boundaries.geojson')['features']
                               if f['properties']['name'] in ['长沙县', '浏阳市', '宁乡市']])
        self.assertLess(urban.intersection(counties).area, 1e-12)

    def test_all_world_consumers_share_boundary_and_original_height_identity(self):
        expected = hashlib.sha256((ROOT / 'data/urban-boundary.geojson').read_bytes()).hexdigest()
        manifest = read(ROOT / 'data/world-manifest.json')
        for name in ['world-manifest.json', 'map.json', 'graph.json']:
            self.assertEqual(read(ROOT / 'data' / name)['productionScope']['boundarySha256'], expected)
        for key, url in manifest['chunks'].items():
            self.assertTrue((ROOT / url).is_file(), key)
        self.assertFalse(read(ROOT / 'data/data-report.json')['coverage']['fullAdministrativePolygonUsed'])
        self.assertEqual(read(ROOT / 'data/building-assets.json')['sourceSha256'], read(ROOT / 'data/building-height-evidence.json')['sourceSha256'])


if __name__ == '__main__':
    unittest.main()
