"""Guard the source mismatch that previously labelled parking P3M as L3."""
from pathlib import Path
from copy import deepcopy
import json, sys, unittest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / '.python-deps'))
from indoor_source import resolve_floor_sources, connector_access, is_tenant_area, is_unbound_facility

OUT = ROOT / 'data/authoring/indoor-network-r36'
read = lambda name: json.loads((OUT / name).read_text('utf-8'))


class IndoorIdentityTests(unittest.TestCase):
    def test_only_unbound_facility_drawings_can_supply_soft_overlays(self):
        self.assertTrue(is_unbound_facility({'Code':'SHECHI','Name':'0'}))
        for a in [{'Code':'shop'},{'Code':'Escalator'},{'Code':'SHECHI','ShopID':'lease'},
                  {'Code':'SHECHI','ShopName':'Unbound label'},
                  {'Code':'SHECHI','ShopID':'lease','ShopName':'Tenant'}]:
            self.assertFalse(is_unbound_facility(a))

    def test_source_tenant_ownership_is_distinct_from_unbranded_facilities(self):
        self.assertTrue(is_tenant_area({'Code':'shop'}))
        self.assertTrue(is_tenant_area({'Code':'shop','ShopName':''}))
        self.assertTrue(is_tenant_area({'Code':'SHECHI','ShopID':'lease','ShopName':'Shop'}))
        self.assertFalse(is_tenant_area({'Code':'SHECHI','Name':'0'}))
        self.assertFalse(is_tenant_area({'Code':'SHECHI','ShopName':'Unbound label'}))
        self.assertFalse(is_tenant_area({'Code':'ground','ShopName':'Public label'}))

    def setUp(self):
        self.catalog, self.graph = read('official-building.json'), read('official-graph.json')
        self.areas = {f'L{i}': read(f'official-areas-L{i}.json') for i in range(1, 8)}

    def resolve(self):
        return resolve_floor_sources(self.catalog, self.graph, self.areas,
                                     list(self.areas), project=58, building=115)

    def test_real_catalog_resolves_nonsequential_ids(self):
        floors, version = self.resolve()
        self.assertEqual([f['identity'][3] for f in floors.values()],
                         ['873', '869', '877', '876', '866', '874', '865'])
        self.assertEqual(version, 'V20261018010238')

    def test_actual_parking_response_cannot_be_consumed_as_l3(self):
        self.areas['L3'] = json.loads((ROOT / 'data/authoring/indoor-circulation-r35/official-getAreaInfo-868.json').read_text('utf-8'))
        with self.assertRaisesRegex(ValueError, 'Area floor identity mismatch.*P3M'):
            self.resolve()

    def test_duplicate_catalog_identity_is_rejected(self):
        floors = self.catalog['v'][0]['Building'][0]['Floor']
        floors.append(deepcopy(floors[0]))
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            self.resolve()

    def test_graph_identity_conflict_is_rejected(self):
        f = next(f for v in self.graph['v'] for f in v['Floor'] if f['Name'] == 'L3')
        f['FloorID'] = 'unmatched-floor-id'
        with self.assertRaisesRegex(ValueError, 'Graph floor identity mismatch'):
            self.resolve()

    def test_mixed_versions_are_rejected(self):
        self.areas['L4']['mapVersion'] = 'different-snapshot'
        with self.assertRaisesRegex(ValueError, 'Mixed indoor map versions'):
            self.resolve()

    def test_real_tenant_destination_stays_distinct_from_public_escalators(self):
        floors, _ = self.resolve()
        access = connector_access(floors, [{'level': 'L1', 'sourcePointId': '197428'},
                                           {'level': 'L2', 'sourcePointId': '197573'}])
        self.assertEqual(access['kind'], 'tenant')
        self.assertFalse(access['publicNavigation'])
        self.assertEqual([e['scope'] for e in access['endpoints']], ['public', 'tenant'])
        owner = access['endpoints'][1]['adjacent'][0]
        self.assertEqual((owner['sourcePointId'], owner['unit'], owner['sourceShopId'], owner['tenant']),
                         ('201640', 'L258', '186181', '百盛美妆'))
        public = connector_access(floors, [{'level': 'L3', 'sourcePointId': '197605'}])
        self.assertEqual(public['kind'], 'public')  # SF23's self-edge is not an extra destination.
        spatial = connector_access(floors, [{'level': 'L1', 'sourcePointId': '197411'}])
        self.assertEqual(spatial['kind'], 'public')
        self.assertEqual(spatial['endpoints'][0]['adjacent'], [])
        self.assertIn({'sourceAreaId': '149180', 'code': 'ground'}, spatial['endpoints'][0]['spaceEvidence'])
        next(n for n in floors['L1']['points'] if n['PointID'] == '202318')['Path'].append({'ID': '197411'})
        incoming = connector_access(floors, [{'level': 'L1', 'sourcePointId': '197411'}])
        self.assertEqual(incoming['kind'], 'public')
        self.assertTrue(any(a['direction'] == 'in' for a in incoming['endpoints'][0]['adjacent']))

    def test_unidentified_or_conflicting_tenant_is_never_promoted_to_public(self):
        floors, _ = self.resolve()
        endpoint = [{'level': 'L2', 'sourcePointId': '197573'}]
        areas = floors['L2']['areas']
        owner = next(a for a in areas if a.get('PointID') == '201640')
        areas.remove(owner)
        self.assertEqual(connector_access(floors, endpoint)['kind'], 'unresolved')
        areas.extend([owner, {**owner, 'ShopID': 'other-tenant'}])
        with self.assertRaisesRegex(ValueError, 'Conflicting connector tenant'):
            connector_access(floors, endpoint)

    def test_missing_connector_neighbour_is_explicitly_rejected(self):
        floors, _ = self.resolve()
        node = next(n for n in floors['L2']['points'] if n['PointID'] == '197573')
        node['Path'] = [{'ID': 'missing'}]
        with self.assertRaisesRegex(ValueError, 'Missing connector adjacent'):
            connector_access(floors, [{'level': 'L2', 'sourcePointId': '197573'}])

    def test_empty_graph_adjacency_requires_a_real_unoccupied_public_source_floor(self):
        floors, _ = self.resolve()
        endpoint = [{'level': 'L1', 'sourcePointId': '197411'}]
        floor = floors['L1']
        ground = next(a for a in floor['areas'] if str(a['id']) == '149180')
        floor['areas'].remove(ground)
        self.assertEqual(connector_access(floors, endpoint)['kind'], 'unresolved')
        floor['areas'].extend([ground, {**ground, 'id': 'private-overlap', 'Code': 'VIP'}])
        result = connector_access(floors, endpoint)
        self.assertFalse(result['publicNavigation'])
        self.assertEqual(result['endpoints'][0]['adjacent'], [])


if __name__ == '__main__':
    unittest.main()
