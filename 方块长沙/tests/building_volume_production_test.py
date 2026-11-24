import unittest
from shapely.geometry import Polygon, mapping
from scripts.extract_region import relevant_way, relevant_relation
from scripts.prepare_data import collect_building_sources, building_payload, blocks_walk_clearance
from scripts.building_volumes import compose_building_volumes
from scripts.building_assets import is_cross_chunk_asset


def way(identifier, points, tags):
    return {'id': identifier, 'tags': tags,
            'nodes': [[identifier * 10 + i, lon, lat] for i, (lon, lat) in enumerate(points)]}


class FormalBuildingVolumeTests(unittest.TestCase):
    def test_cross_chunk_counts_exported_cuts_in_signed_cells_not_redundant_frames(self):
        whole = {'sourceFootprint': {'polygon': [[-1024, -1024], [0, -1024], [0, 0], [-1024, 0]]}}
        cut = {'sourceFootprint': {'polygon': [[-1024, -1024], [1, -1024], [1, 0], [-1024, 0]]}}
        self.assertFalse(is_cross_chunk_asset(whole, -1, -1))
        self.assertTrue(is_cross_chunk_asset(cut, -1, -1))
        self.assertFalse(is_cross_chunk_asset({'polygon': whole['sourceFootprint']['polygon']}, -1, -1))

    def test_extractor_keeps_part_and_composition_roles(self):
        self.assertTrue(relevant_way({'building:part': 'yes'}))
        self.assertTrue(relevant_relation({'type': 'building'}))
        self.assertTrue(relevant_relation({'type': 'multipolygon', 'building:part': 'yes'}))
        self.assertFalse(relevant_relation({'type': 'route'}))

    def test_formal_source_collection_preserves_multipolygon_part_holes_and_skips_container_solid(self):
        outer = [(113, 28.2), (113.001, 28.2), (113.001, 28.201), (113, 28.201), (113, 28.2)]
        inner = [(113.0004, 28.2004), (113.0006, 28.2004), (113.0006, 28.2006), (113.0004, 28.2006), (113.0004, 28.2004)]
        source = {'boundary': mapping(Polygon(outer)), 'ways': [way(1, outer, {'building': 'yes', 'building:levels': '4'}),
                  way(2, outer, {}), way(3, inner, {})], 'relations': [
            {'id': 9, 'tags': {'type': 'building', 'building': 'yes'}, 'members': [{'type': 'w', 'ref': 1, 'role': 'outline'}]},
            {'id': 10, 'tags': {'type': 'multipolygon', 'building:part': 'yes', 'building:levels': '22', 'building:min_level': '4'},
             'members': [{'type': 'w', 'ref': 2, 'role': 'outer'}, {'type': 'w', 'ref': 3, 'role': 'inner'}]}]}
        records, rejected = collect_building_sources(source)
        self.assertEqual(rejected, [])
        self.assertEqual({r['assetSource']['key'] for r in records}, {'way/1', 'relation/10'})
        part = next(r for r in records if r['assetSource']['key'] == 'relation/10')
        self.assertEqual(len(part['geometry'].interiors), 1)
        volumes, audit = compose_building_volumes(records, source['relations'])
        produced = [v for v in volumes if v['assetSource']['key'] == 'relation/10']
        self.assertEqual(audit['partCount'], 1)
        self.assertTrue(produced)
        for v in produced:
            p = building_payload(v, v['geometry'], lambda x, z: 50 + x / 1000 + z / 1000)
            self.assertEqual(p['height'], 66)
            self.assertEqual(p['facadeBounds'], {'minHeight': 12.0, 'maxHeight': 66.0})
            self.assertEqual(p['heightProvenance']['rawBuildingLevelsTag'], '22')
            self.assertEqual(p['volumeBounds']['minHeight'], 12)
            self.assertEqual(len(p['holes']), 1)
            self.assertEqual(len(p['facadeFootprint']['holes']), 1)
        datums = [building_payload(v, v['geometry'], lambda x, z: x / 100 + z / 100)['baseDatum'] for v in volumes]
        self.assertTrue(all(d == datums[0] for d in datums))

    def test_routing_does_not_block_the_shadow_of_an_upper_floor(self):
        self.assertFalse(blocks_walk_clearance({'volumeBounds': {'minHeight': 12, 'maxHeight': 66}}))
        self.assertTrue(blocks_walk_clearance({'volumeBounds': {'minHeight': 1.5, 'maxHeight': 3}}))
        self.assertFalse(blocks_walk_clearance({'height': 6, 'assetSource': {'tags': {'building': 'roof'}}}))
        self.assertTrue(blocks_walk_clearance({'height': 6, 'assetSource': {'tags': {'building': 'yes', 'min_height': '99'}}}))


if __name__ == '__main__':
    unittest.main()
