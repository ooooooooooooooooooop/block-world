import unittest
from copy import deepcopy
from scripts.building_exteriors import compile_exteriors, compile_world
from shapely.geometry import Polygon
from tempfile import TemporaryDirectory
from pathlib import Path
import json


def building(key, ring, *, holes=None, base=10, height=12):
    return {'id': key.split('/')[1], 'name': key, 'height': height, 'heightSource': 'height-tag',
            'assetSource': {'key': key, 'tags': {'building': 'apartments', 'height': str(height)}},
            'heightProvenance': {'sourceId': key.split('/')[1]},
            'baseDatum': {'x': 0, 'z': 0, 'elevation': base}, 'polygon': ring, 'holes': holes or []}


class BuildingExteriorPipelineTests(unittest.TestCase):
    def compile(self, *rows):
        return compile_exteriors([{'buildings': list(rows)}], 'a'*64)

    def test_nested_source_buildings_keep_both_facts_and_classify_shared_exterior(self):
        a = building('way/1', [[0, 0], [20, 0], [20, 20], [0, 20]])
        b = building('way/2', [[0, 0], [8, 0], [8, 8], [0, 8]], height=6, base=11)
        before = deepcopy([a, b]);c = self.compile(a, b)
        self.assertEqual([a, b], before)
        self.assertEqual(len(c['records']), 2)
        masks = c['records'][1]['neighbours'][0]['walls']
        self.assertEqual({m['kind'] for m in masks}, {'buried', 'coincident'})
        self.assertEqual(c['records'][1]['source']['height'], 6)
        self.assertNotIn('parentKey', c['records'][1]['source'])

    def test_touching_shared_wall_is_hidden_on_both_sides_without_cap_overlap(self):
        c = self.compile(building('way/1', [[0, 0], [10, 0], [10, 10], [0, 10]]),
                         building('way/2', [[10, 0], [20, 0], [20, 10], [10, 10]]))
        self.assertEqual(c['counts']['pairs'], 1)
        self.assertEqual(c['counts']['overlappingPairs'], 0)
        for r in c['records']:
            n = r['neighbours'][0]
            self.assertFalse(n['caps'])
            self.assertEqual(len(n['walls']), 1)
            self.assertEqual(n['walls'][0]['kind'], 'buried')

    def test_courtyard_is_not_filled_by_an_unrelated_building_inside_the_hole(self):
        a = building('way/1', [[0, 0], [20, 0], [20, 20], [0, 20]], holes=[[[4, 4], [16, 4], [16, 16], [4, 16]]])
        b = building('way/2', [[6, 6], [12, 6], [12, 12], [6, 12]])
        self.assertEqual(self.compile(a, b)['records'], [])

    def test_canonical_cross_chunk_plan_and_order_are_stable(self):
        source = building('way/1', [[-1100, 0], [-980, 0], [-980, 20], [-1100, 20]])
        cut = dict(source, sourceFootprint={'polygon': source['polygon']}, polygon=[[-1024, 0], [-980, 0], [-980, 20], [-1024, 20]])
        peer = building('way/2', [[-1080, 0], [-1040, 0], [-1040, 10], [-1080, 10]])
        a = compile_exteriors([{'buildings': [source, peer]}, {'buildings': [cut]}], 'a'*64)
        b = compile_exteriors([{'buildings': [cut]}, {'buildings': [peer, source]}], 'a'*64)
        self.assertEqual(a, b)
        self.assertTrue(Polygon(a['records'][0]['source']['polygon']).equals(Polygon(source['polygon'])))

    def test_declared_composition_and_invalid_source_are_explicitly_preserved_as_exclusions(self):
        a = building('way/1', [[0, 0], [10, 0], [10, 10], [0, 10]])
        a['structure'] = {'id': 'part:1'}
        b = building('way/2', [[0, 0], [1, 0], [2, 0]])
        c = self.compile(a, b)
        self.assertEqual(c['records'], [])
        self.assertEqual(c['excluded']['structuredSourceKeys'], ['way/1'])
        self.assertEqual(c['excluded']['invalidSources'][0]['sourceKey'], 'way/2')

    def test_staged_compilation_binds_to_chunk_bytes_and_leaves_input_manifest_untouched(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary);source = root/'source';output = root/'output';(source/'chunks').mkdir(parents=True)
            manifest = {'chunks': {'0_0': 'data/chunks/0_0.json'}}
            (source/'world-manifest.json').write_text(json.dumps(manifest), encoding='utf8')
            (source/'building-assets.json').write_text(json.dumps({'sourceSha256': 'a'*64}), encoding='utf8')
            rows = [building('way/1', [[0, 0], [10, 0], [10, 10], [0, 10]]), building('way/2', [[0, 0], [5, 0], [5, 5], [0, 5]])]
            chunk = source/'chunks/0_0.json';chunk.write_text(json.dumps({'buildings': rows}), encoding='utf8')
            first = compile_world(source, output)
            self.assertEqual(json.loads((source/'world-manifest.json').read_text(encoding='utf8')), manifest)
            self.assertEqual(json.loads((output/'world-manifest.json').read_text(encoding='utf8'))['buildingExteriors']['chunksSha256'], first['chunksSha256'])
            chunk.write_text(json.dumps({'buildings': rows})+' ', encoding='utf8')
            self.assertNotEqual(compile_world(source, output)['chunksSha256'], first['chunksSha256'])


if __name__ == '__main__':
    unittest.main()
