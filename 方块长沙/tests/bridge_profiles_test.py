from hashlib import sha256
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'.python-deps'), str(ROOT/'scripts')]
from shapely.geometry import LineString
from bridge_profiles import compile_bridge_profiles, resolved_height

ROAD_PROFILES = json.loads((ROOT/'data/road-profiles.json').read_text('utf8'))
OPTIONS = ROAD_PROFILES['bridge']


def road(key, nodes, bridge=False, layer=0, kind='footway', width=2):
    line = LineString([(n[1], n[2]) for n in nodes])
    return {'id': key, 'sourceNodes': nodes, 'bridge': bridge, 'geometry': line, 'worldLine': line,
            'width': width, 'renderMargin': width*1.25,
            'tags': {'highway': kind, 'layer': str(layer)}}


class BridgeProfilesTests(unittest.TestCase):
    def test_empty_component_adoption_preserves_r179(self):
        roads = [road(1, [(1,0,0),(2,50,0)], bridge=True, layer=1),
                 road(2, [(3,20,-5),(4,20,5)])]
        args = (roads, lambda *_: 0, lambda x,z: (x,z), OPTIONS)
        self.assertEqual(compile_bridge_profiles(*args),
                         compile_bridge_profiles(*args, component_adoptions=[]))
        if not ROAD_PROFILES.get('componentAdoptions'):
            self.assertEqual(sha256((ROOT/'data/bridge-elevations.json').read_bytes()).hexdigest(),
                             'c93b2fb82f635b18d9530b2bb0e9ee34d276e4573c4a448caccfe41ccbb68b70')

    def test_malanshan_released_bindings_are_isolated_and_recover_their_targets(self):
        expected = {
            'malanshan-1': (1042529053, [1042529052, 1042529054], [1042529036], 4),
            'malanshan-2': (1042529055, [1042529054, 1042529056], [1362860840], 4),
            'malanshan-mangguo': (1042529057, [1042529056, 1042529058], [1012354320, 1012354328], 10),
            'malanshan-3': (1042529059, [1042529058, 1042529060], [1362860853], 4),
        }
        catalogue = json.loads((ROOT/'data/bridge-elevations.json').read_text('utf8'))
        applied = {item.get('sourceBinding', {}).get('id'): item for item in catalogue['deckLinks']['applied']}
        bindings = {item['id']: item for item in ROAD_PROFILES['deckBindings'] if item['id'].startswith('malanshan-')}
        self.assertEqual(bindings.keys(), expected.keys())
        for ident, (host, approaches, lowers, recovered) in expected.items():
            with self.subTest(binding=ident):
                binding = bindings[ident]
                self.assertEqual((binding['host'], binding['approachWays'], binding['clearanceLowerWays']),
                                 (host, approaches, lowers))
                self.assertEqual(binding['memberKind'], 'single-footbridge')
                self.assertEqual(binding['members'], [])
                self.assertIs(binding['isolatedClearanceRepair'], True)
                fit = applied[ident]
                self.assertIs(fit['estimated'], True)
                self.assertEqual(fit['solverStatus'], 0)
                self.assertEqual(fit['recoveredTargetSamples'], recovered)
                target = [row for row in catalogue['constraints'] if row['upper'] == host and row['lower'] in lowers]
                self.assertEqual(len(target), recovered)
                self.assertTrue(all(row['passed'] for row in target))

    def test_r177_released_bindings_are_isolated_and_recover_their_targets(self):
        expected = {
            'r177-wuyi-baisha-1530649745': (1530649745, [1527090428], [184964585, 1551657762], 17),
            'r177-guitang-mulian-186030198': (186030198, [1550060828, 1550060833], [1413216820], 5),
            'r177-guitang-mulian-186030217': (186030217, [1550060797, 1550060798], [1413216820], 5),
            'r177-liuyang-binhe-834619693': (834619693, [442410306, 834619694], [557823231, 1551662410], 12),
            'r177-yuelu-tongzipo-390446840': (390446840, [390447172, 390449541, 757746730], [1526437356, 1530747571], 12),
            'r177-changwang-north-ring-1485469672': (1485469672, [1485469673, 1485469678], [357518132, 389528957], 18),
            'r177-changwang-north-ring-1485469681': (1485469681, [1485469680, 1485469709], [357518132, 389528957], 18),
            'r177-riverside-ramp-406834328': (406834328, [405088779, 406834326], [357518153, 1450638072], 10),
            'r177-xianfeng-103279832': (103279832, [103279756, 103279809], [103279597, 554688204, 1299836268, 1299836269], 24),
            'r177-xianfeng-103280038': (103280038, [103279655, 103279860], [103279597, 554688204, 1299836268, 1299836269], 24),
        }
        catalogue = json.loads((ROOT/'data/bridge-elevations.json').read_text('utf8'))
        applied = {item.get('sourceBinding', {}).get('id'): item for item in catalogue['deckLinks']['applied']}
        bindings = {item['id']: item for item in ROAD_PROFILES['deckBindings'] if item['id'].startswith('r177-')}
        self.assertEqual(bindings.keys(), expected.keys())
        preexisting = {k for item in ROAD_PROFILES['deckBindings'] if not item['id'].startswith('r177-')
                       for k in [item['host'], *item['members'], *item.get('approachWays', [])]}
        for ident, (host, approaches, lowers, recovered) in expected.items():
            with self.subTest(binding=ident):
                binding = bindings[ident]
                self.assertEqual((binding['host'], binding['approachWays'], binding['clearanceLowerWays']),
                                 (host, approaches, lowers))
                self.assertEqual(binding['memberKind'], 'single-bridge')
                self.assertEqual(binding['members'], [])
                self.assertIs(binding['isolatedClearanceRepair'], True)
                editable = {host, *approaches}
                self.assertFalse(editable & preexisting)
                fit = applied[ident]
                self.assertIs(fit['estimated'], True)
                self.assertIs(fit['isolatedClearanceRepair'], True)
                self.assertEqual(fit['solverStatus'], 0)
                self.assertEqual(fit['recoveredTargetSamples'], recovered)
                self.assertEqual(fit['editableWays'], [f'way/{key}' for key in sorted(editable)])
                target = [row for row in catalogue['constraints'] if row['upper'] == host and row['lower'] in lowers]
                self.assertEqual(len(target), fit['clearanceRepairSamples'])
                self.assertTrue(all(row['passed'] and row['adoptedDeckY'] >= row['requiredDeckY'] - 1e-6
                                    for row in target))

    def test_r178_screened_bindings_are_absent_from_the_released_profile(self):
        verification = ROOT.parent/'研究资料/artifacts/clearance-r178/verification.json'
        report = json.loads(verification.read_text('utf8'))
        groups = report['groups']
        catalogue = json.loads((ROOT/'data/bridge-elevations.json').read_text('utf8'))
        released = {item['id'] for item in ROAD_PROFILES['deckBindings']}
        applied = {item.get('sourceBinding', {}).get('id') for item in catalogue['deckLinks']['applied']}
        self.assertEqual(len({group['id'] for group in groups}), 12)
        self.assertEqual(report['recoveredIndices'], [])
        self.assertEqual(report['adoptedFiles'], [])
        for group in groups:
            with self.subTest(group=group['id']):
                self.assertEqual(group['decision'], 'skipped')
                self.assertTrue(group['reason'])
                self.assertEqual({fit['host'] for fit in group['bindingsTried']}, set(group['uppers']))
                for fit in group['bindingsTried']:
                    self.assertIs(fit['isolatedClearanceRepair'], True)
                    self.assertNotIn(fit['id'], released | applied)

    def test_r179_released_bindings_are_isolated_and_recover_their_targets(self):
        expected = {
            'r179-linkeda-417634849': (417634849, [307005412, 417634850], 1346840188, 6, 'single-bridge'),
            'r179-service-1503336476': (1503336476, [1503528474, 1503336475], 1503336477, 5, 'single-bridge'),
            'r179-north-footbridge-c-1042837370': (1042837370, [1042837369, 1042837357], 486907621, 4, 'single-footbridge'),
        }
        catalogue = json.loads((ROOT/'data/bridge-elevations.json').read_text('utf8'))
        bindings = {b['id']: b for b in ROAD_PROFILES['deckBindings'] if b['id'].startswith('r179-')}
        applied = {f['sourceBinding']['id']: f for f in catalogue['deckLinks']['applied']
                   if f.get('sourceBinding', {}).get('id', '').startswith('r179-')}
        self.assertEqual(bindings.keys(), expected.keys())
        self.assertEqual(applied.keys(), expected.keys())
        reserved = {key for b in ROAD_PROFILES['deckBindings'] if b['id'] not in expected
                    for key in [b['host'], *b['members'], *b.get('approachWays', [])]}
        for ident, (host, approaches, lower, count, kind) in expected.items():
            with self.subTest(binding=ident):
                binding = bindings[ident]
                fit = applied[ident]
                editable = {host, *approaches}
                self.assertTrue(reserved.isdisjoint(editable))
                reserved.update(editable)
                self.assertEqual((binding['host'], binding['approachWays'], binding['clearanceLowerWays']),
                                 (host, approaches, [lower]))
                self.assertEqual((binding['memberKind'], binding['members']), (kind, []))
                self.assertIs(binding['isolatedClearanceRepair'], True)
                self.assertIs(fit['isolatedClearanceRepair'], True)
                self.assertIs(fit['estimated'], True)
                self.assertEqual(fit['solverStatus'], 0)
                self.assertEqual(fit['editableWays'], [f'way/{key}' for key in sorted(editable)])
                self.assertEqual(fit['recoveredTargetSamples'], count)
                targets = [row for row in catalogue['constraints'] if (row['upper'], row['lower']) == (host, lower)]
                self.assertEqual(len(targets), count)
                self.assertTrue(all(r['passed'] and r['adoptedDeckY'] >= r['requiredDeckY'] - 1e-6 for r in targets))

    def compile(self, roads):
        return compile_bridge_profiles(roads, lambda x,z: 10, lambda x,z:(x,z), OPTIONS)

    def test_crossing_clearance_covers_full_road_width_and_preserves_bridge_banks(self):
        upper=road(1, [(1,0,0),(2,100,0)], True, 1)
        lower=road(2, [(3,50,-20),(4,50,20)], width=8)
        profiles, nodes, evidence=self.compile([upper, lower])
        self.assertGreater(profiles[1]['arch'], 1.5)
        self.assertEqual(nodes[1],10);self.assertEqual(nodes[2],10)
        self.assertTrue(all(c['passed'] for c in evidence['constraints']))
        self.assertGreater(len(evidence['constraints']),2)
        self.assertGreaterEqual(resolved_height(upper,profiles[1],50,nodes)-OPTIONS['deckDepth']-10,OPTIONS['pedestrianClearance'])

    def test_native_join_propagates_into_another_bridge_without_inventing_a_crossing(self):
        main=road(1,[(1,0,0),(2,50,0),(3,100,0)],True,1)
        ramp=road(2,[(2,50,0),(4,50,30)],True,1)
        lower=road(3,[(5,25,-20),(6,25,20)])
        profiles,nodes,evidence=self.compile([main,ramp,lower])
        self.assertAlmostEqual(resolved_height(main,profiles[1],50,nodes),resolved_height(ramp,profiles[2],0,nodes))
        self.assertGreater(nodes[2],11.5)
        self.assertFalse(any(c['lower']==2 for c in evidence['constraints']))

    def test_shared_ground_landing_and_same_layer_crossings_are_not_underpasses(self):
        bridge=road(1,[(1,0,0),(2,100,0)],True,1)
        landing=road(2,[(1,0,0),(3,0,30)])
        same_layer=road(3,[(4,50,-20),(5,50,20)],False,1)
        profiles,nodes,evidence=self.compile([bridge,landing,same_layer])
        self.assertEqual(evidence['constraints'],[])
        self.assertEqual(profiles[1]['arch'],1.5)

    def test_impossible_near_bank_clearance_remains_explicit_instead_of_a_steep_spike(self):
        bridge=road(1,[(1,0,0),(2,10,0)],True,1)
        lower=road(2,[(3,1,-10),(4,1,10)],kind='residential',width=5)
        profiles,nodes,evidence=self.compile([bridge,lower])
        self.assertTrue(evidence['unresolved'])
        self.assertLessEqual(4*(profiles[1]['arch']-1.5)/10,OPTIONS['maximumAddedGrade'])

    def test_upper_bridge_tracks_a_lower_bridge_after_its_clearance_is_repaired(self):
        lower=road(1,[(1,0,0),(2,200,0)],True,1)
        ground=road(2,[(3,100,-30),(4,100,30)],kind='residential')
        upper=road(3,[(5,-100,-200),(6,300,200)],True,2)
        profiles,nodes,evidence=self.compile([lower,ground,upper])
        self.assertFalse(evidence['unresolved'])
        self.assertGreater(profiles[3]['arch'],profiles[1]['arch'])
        self.assertTrue(any(c['clearance']==OPTIONS['roadClearance'] for c in evidence['constraints']))
        self.assertTrue(any(c['upper']==3 and c['lower']==1 for c in evidence['constraints']))

    def test_invalid_numeric_contract_fails_before_production(self):
        with self.assertRaisesRegex(ValueError,'sampleMetres'):
            compile_bridge_profiles([],lambda x,z:10,lambda x,z:(x,z),{**OPTIONS,'sampleMetres':0})

    def test_split_bridge_junction_is_not_a_ground_bank_and_propagates_bounded_lift(self):
        spans=[road(1,[(1,0,0),(2,80,0)],True,1),road(2,[(2,80,0),(3,90,0)],True,1),road(3,[(3,90,0),(4,200,0)],True,1)]
        ground=[road(4,[(1,0,0),(5,-10,0)]),road(5,[(4,200,0),(6,210,0)])]
        lower=road(6,[(7,85,-20),(8,85,20)],kind='residential',width=5)
        p,n,e=self.compile(spans+ground+[lower])
        self.assertFalse(e['unresolved'])
        self.assertEqual(n[1],10);self.assertEqual(n[4],10)
        self.assertGreater(n[2],10);self.assertGreater(n[3],10)
        self.assertTrue(any(not c['priorPassed'] and c['passed'] for c in e['constraints']))
        for r in spans:
            profile=p[r['id']]
            for i,node in enumerate(r['sourceNodes']):
                self.assertAlmostEqual(resolved_height(r,profile,profile['cumulative'][i],n),n[node[0]])
            knots=profile.get('networkCorrection',[])
            for a,b in zip(knots,knots[1:]):
                self.assertLessEqual(abs(a[1]-b[1]),OPTIONS['maximumAddedGrade']*(b[0]-a[0])+1e-6)

    def test_network_rejects_impossible_bank_without_changing_ground_or_previous_passes(self):
        spans=[road(1,[(1,0,0),(2,4,0)],True,1),road(2,[(2,4,0),(3,8,0)],True,1)]
        ground=[road(3,[(1,0,0),(4,-10,0)]),road(4,[(3,8,0),(5,18,0)])]
        lower=road(5,[(6,4,-20),(7,4,20)],kind='residential',width=5)
        p,n,e=self.compile(spans+ground+[lower])
        self.assertTrue(e['unresolved'])
        self.assertTrue(all(not t['accepted'] for t in e['network']['attempts']))
        self.assertFalse(e['network']['changed']);self.assertEqual(n[1],10);self.assertEqual(n[3],10)

    def test_unanchored_bridge_component_stays_explicit_instead_of_floating(self):
        a=road(1,[(1,0,0),(2,4,0)],True,1);b=road(2,[(2,4,0),(3,8,0)],True,1)
        lower=road(3,[(6,4,-20),(7,4,20)],kind='residential',width=5)
        p,n,e=self.compile([a,b,lower])
        self.assertTrue(e['unresolved']);self.assertFalse(e['network']['changed'])

    def test_network_does_not_join_different_native_ids_at_identical_coordinates(self):
        a=road(1,[(1,0,0),(2,4,0)],True,1);b=road(2,[(9,4,0),(3,8,0)],True,1)
        lower=road(3,[(6,4,-20),(7,4,20)],kind='residential',width=5)
        ground=road(4,[(1,0,0),(4,-20,0)])
        p,n,e=self.compile([a,b,lower,ground])
        self.assertFalse(e['network']['changed'])

    def test_lifting_a_lower_bridge_cannot_destroy_a_previously_clear_upper_crossing(self):
        spans=[road(1,[(1,0,0),(2,80,0)],True,1),road(2,[(2,80,0),(3,90,0)],True,1),road(3,[(3,90,0),(4,200,0)],True,1)]
        banks=[road(4,[(1,0,0),(5,-10,0)]),road(5,[(4,200,0),(6,210,0)])]
        ground=road(6,[(7,85,-30),(8,85,30)],kind='residential',width=5)
        upper=road(7,[(9,85,-2),(10,85,2)],True,2)
        height=lambda x,z:15 if abs(z)<=2.001 and abs(z)>.001 else 10
        p,n,e=compile_bridge_profiles(spans+banks+[ground,upper],height,lambda x,z:(x,z),OPTIONS)
        valid=[c for c in e['constraints'] if c['priorPassed']]
        self.assertTrue(valid)
        self.assertTrue(all(c['passed'] for c in valid))
        self.assertTrue(any(not t['accepted'] for t in e['network']['attempts']))
        self.assertTrue(e['unresolved'],'Impossible bank remains explicit rather than bypassing the upper deck')

    def test_vehicle_structural_owner_is_kept_without_creating_pedestrian_permission(self):
        owner=road(1,[(1,0,0),(2,100,0),(3,200,0)],True,1,kind='trunk')
        connector=road(2,[(4,100,-30),(2,100,0)],True,1)
        _,filtered,_=self.compile([connector])
        p,n,e=self.compile([owner,connector])
        self.assertGreater(n[2],filtered[2])
        self.assertEqual(owner['tags']['highway'],'trunk')
        self.assertAlmostEqual(resolved_height(connector,p[2],p[2]['length'],n),n[2])

    def test_covered_connector_is_not_a_terrain_anchor_and_uses_one_profile(self):
        spans=[road(1,[(1,0,0),(2,80,0)],True,1),road(2,[(2,80,0),(3,90,0)],True,1),road(3,[(3,90,0),(4,200,0)],True,1)]
        banks=[road(4,[(1,0,0),(5,-10,0)]),road(5,[(4,200,0),(6,210,0)])]
        covered=road(6,[(2,80,0),(7,80,60)],False,-1);covered['tags']['tunnel']='yes'
        bank=road(7,[(7,80,60),(8,80,70)])
        lower=road(8,[(9,85,-20),(10,85,20)])
        p,n,e=self.compile(spans+banks+[covered,bank,lower])
        self.assertFalse(e['unresolved']);self.assertGreater(n[2],10);self.assertEqual(n[7],10)
        self.assertGreater(resolved_height(covered,p[6],0,n),10)
        self.assertGreater(resolved_height(covered,p[6],20,n),10)

    def test_short_same_deck_tail_uses_the_long_public_deck_and_preserves_native_end(self):
        parent=road(1,[(1,80,0),(2,280,0)],True,1)
        member=road(2,[(3,80,-30),(1,80,0),(4,100,2)],True,1)
        host=road(3,[(5,0,2),(4,100,2),(6,300,2)],True,1,kind='trunk')
        bank=road(4,[(2,280,0),(6,300,2)])
        p,n,e=compile_bridge_profiles([parent,member,host,bank],lambda x,z:8 if z==2 else 10,lambda x,z:(x,z),OPTIONS)
        self.assertEqual(len(e['deckLinks']['applied']),1)
        for d in [30,35,40,45,p[2]['length']]:
            q=member['worldLine'].interpolate(d);s=parent['worldLine'].project(q)
            self.assertAlmostEqual(resolved_height(member,p[2],d,n),resolved_height(parent,p[1],s,n),delta=.02)
        self.assertAlmostEqual(n[4],resolved_height(member,p[2],p[2]['length'],n))

    def test_complete_deck_binding_never_pulls_an_isolated_notch_into_vehicle_owner(self):
        parent=road(1,[(1,80,0),(2,480,0)],True,1)
        member=road(2,[(3,80,-30),(1,80,0),(4,100,2)],True,1)
        host=road(3,[(5,0,2),(4,100,2),(6,300,2)],True,1,kind='trunk')
        banks=[road(4,[(2,480,0),(7,510,0)]),road(5,[(5,0,2),(8,-20,2)]),road(6,[(6,300,2),(9,320,2)])]
        height=lambda x,z:15 if z==2 else 10
        p,n,e=compile_bridge_profiles([parent,member,host]+banks,height,lambda x,z:(x,z),OPTIONS)
        self.assertEqual(len(e['deckLinks']['applied']),1)
        self.assertGreater(n[4],10,'A signed fit reconciles both decks instead of copying the low side-lane point')
        for k,r in [(1,parent),(2,member),(3,host)]:
            knots=p[k].get('networkCorrection',[])
            for a,b in zip(knots,knots[1:]):
                ya=resolved_height(r,p[k],a[0],n);yb=resolved_height(r,p[k],b[0],n)
                self.assertLessEqual(abs(ya-yb),OPTIONS['maximumAddedGrade']*(b[0]-a[0])+1e-5)
            for d,node in zip(p[k]['cumulative'],r['sourceNodes']):
                self.assertAlmostEqual(resolved_height(r,p[k],d,n),n[node[0]],places=5)
        self.assertEqual(n[5],15);self.assertEqual(n[6],15);self.assertEqual(n[2],10)
        for step in range(41):
            d=30+step*.5
            q=member['worldLine'].interpolate(d)
            s=host['worldLine'].project(q)
            self.assertAlmostEqual(resolved_height(member,p[2],d,n),
                                   resolved_height(host,p[3],s,n),delta=.01)
        json.dumps(e)  # Solver scalars must remain a publishable JSON contract.

    def test_complete_deck_binding_rejects_a_nearby_unjoined_owner(self):
        parent=road(1,[(1,80,0),(2,280,0)],True,1)
        member=road(2,[(3,80,-30),(1,80,0),(4,100,2)],True,1)
        host=road(3,[(99,0,2),(98,300,2)],True,1,kind='trunk')
        _,_,e=self.compile([parent,member,host])
        self.assertFalse(e['deckLinks']['applied'])

    def test_infeasible_shared_deck_keeps_fixed_banks_and_rolls_back_all_fields(self):
        from unittest.mock import patch
        parent=road(1,[(1,80,0),(2,280,0)],True,1)
        member=road(2,[(3,80,-30),(1,80,0),(4,100,2)],True,1)
        host=road(3,[(5,0,2),(4,100,2),(6,300,2)],True,1,kind='trunk')
        banks=[road(4,[(2,280,0),(7,310,0)]),road(5,[(5,0,2),(8,-20,2)]),road(6,[(6,300,2),(9,320,2)])]
        height=lambda x,z:15 if z==2 else 10
        def compile():return compile_bridge_profiles([parent,member,host]+banks,height,lambda x,z:(x,z),OPTIONS)
        with patch('bridge_profiles.discover_deck_assemblies',return_value=[]):
            before,original,_=compile()
        after,n,e=compile()
        self.assertFalse(e['deckLinks']['applied']);self.assertTrue(e['deckLinks']['rejected'])
        self.assertEqual(n,original)
        for k in before:self.assertEqual(before[k].get('networkCorrection'),after[k].get('networkCorrection'))

    def test_unjoined_nearby_bridge_does_not_become_a_deck_binding(self):
        parent=road(1,[(1,80,0),(2,280,0)],True,1)
        member=road(2,[(3,80,-30),(99,80,0),(4,100,2)],True,1)
        host=road(3,[(4,100,2),(5,300,2)],True,1,kind='trunk')
        _,_,e=self.compile([parent,member,host])
        self.assertFalse(e['deckLinks']['applied'])

    def test_source_bound_side_path_shares_the_owner_only_over_its_real_overlap(self):
        host=road(1,[(1,-50,0),(12,180,0),(2,200,0)],True,2,kind='primary',width=6)
        approach=road(2,[(3,-75,20),(4,-40,4),(5,100,4)],True,1,kind='cycleway',width=2.5)
        tail=road(3,[(5,100,4),(6,180,4)],True,1,kind='cycleway',width=2.5)
        anchors=[road(4,[(1,-50,0),(7,-60,0)]),road(5,[(2,200,0),(8,210,0)]),road(6,[(3,-75,20),(9,-85,20)])]
        binding={'id':'documented-side','host':1,'members':[2,3],'side':'right',
                 'maxDistanceMetres':6.5,'minimumOverlapMetres':10,
                 'evidence':['https://example.org/documented-side'],
                 'verticalOffsetMetres':.14,
                 'graphJoins':[{'member':3,'memberNode':6,'hostNode':12}]}
        p,n,e=compile_bridge_profiles([host,approach,tail]+anchors,lambda x,z:10,lambda x,z:(x,z),OPTIONS,[binding])
        self.assertTrue(any(a.get('sourceBinding',{}).get('id')=='documented-side' for a in e['deckLinks']['applied']),e['deckLinks'])
        self.assertEqual(n[3],10,'The mapped ground end must remain a ground anchor')
        self.assertAlmostEqual(n[6]-n[12],.14,delta=.015,msg='The path base includes the owner sidewalk rise')
        for member,distance in [(approach,90),(tail,45)]:
            q=member['worldLine'].interpolate(distance);owner=host['worldLine'].project(q)
            self.assertAlmostEqual(resolved_height(member,p[member['id']],distance,n)-resolved_height(host,p[1],owner,n),.14,delta=.02)

    def test_estimated_height_control_is_applied_only_to_an_accepted_shared_span(self):
        host=road(1,[(1,0,0),(2,160,0)],True,2,kind='primary')
        member=road(2,[(3,160,6),(4,0,6)],True,2,kind='primary')
        host['tags']['name']=member['tags']['name']='Shared bridge'
        banks=[road(3,[(1,0,0),(5,-10,0)]),road(4,[(2,160,0),(6,170,0)]),
               road(5,[(3,160,6),(7,170,6)]),road(6,[(4,0,6),(8,-10,6)])]
        under=road(7,[(9,80,-10),(10,80,15)])
        control={'ground':[80,-8],'deck':[80,0],'minimumRiseMetres':3.2,'maximumRiseMetres':4,
                 'basis':'Four levels shown in fixture reference'}
        binding={'id':'same-bridge','host':1,'members':[2],'memberKind':'parallel-carriageway','side':'right',
                 'maxDistanceMetres':8,'minimumOverlapMetres':80,'ownerEndMarginMetres':12,
                 'evidence':['https://example.org/bridge'],'heightControls':[control]}
        independent=[road(20,[(20,80,1000),(21,480,1000)],True,1),
                     road(21,[(22,80,970),(20,80,1000),(23,100,1002)],True,1),
                     road(22,[(24,0,1002),(23,100,1002),(25,300,1002)],True,1,kind='trunk'),
                     road(23,[(21,480,1000),(26,510,1000)]),
                     road(24,[(24,0,1002),(27,-20,1002)]),
                     road(25,[(25,300,1002),(28,320,1002)])]
        roads=[host,member,under]+banks+independent
        ground=lambda x,z:15 if z==1002 else 10
        baseline,old_nodes,old_evidence=compile_bridge_profiles(roads,ground,lambda x,z:(x,z),OPTIONS)
        self.assertEqual(len(old_evidence['deckLinks']['applied']),1)
        def compile(control):
            return compile_bridge_profiles(roads,ground,lambda x,z:(x,z),OPTIONS,
                                           [{**binding,'heightControls':[control]}])
        p,n,e=compile(control)
        self.assertEqual(e['deckLinks']['applied'][-1]['heightControls'][0]['groundReference']['y'],10)
        self.assertEqual(e['deckLinks']['applied'][0],old_evidence['deckLinks']['applied'][0])
        self.assertEqual(e['deckLinks']['heightControlledWays'],['way/1','way/2'])
        for r in independent:
            self.assertEqual(p[r['id']],baseline[r['id']])
            for node,*_ in r['sourceNodes']:
                self.assertEqual(n.get(node),old_nodes.get(node))
        self.assertAlmostEqual(resolved_height(host,p[1],80,n),13.6,delta=.02)
        self.assertAlmostEqual(resolved_height(member,p[2],80,n),13.6,delta=.02)
        self.assertAlmostEqual(resolved_height(host,p[1],40,n),11.8,delta=.02)
        self.assertEqual([n[k] for k in (1,2,3,4)],[10]*4)
        self.assertTrue(all(c['passed'] for c in e['constraints']))
        _,_,failed=compile({**control,'minimumRiseMetres':1,'maximumRiseMetres':2})
        self.assertEqual(failed['deckLinks']['applied'],old_evidence['deckLinks']['applied'])
        self.assertTrue(all(c['passed'] for c in failed['constraints']))
        with self.assertRaisesRegex(ValueError,'outside its shared section'):
            compile({**control,'ground':[1,-8],'deck':[1,0]})

    def test_declared_side_path_requires_identity_side_and_source_evidence(self):
        from bridge_deck_links import declared_deck_assemblies
        host=road(1,[(1,0,0),(2,120,0)],True,2,kind='primary',width=6)
        member=road(2,[(3,0,4),(4,100,4)],True,1,kind='cycleway',width=2.5)
        disconnected=road(3,[(5,100,4),(6,110,4)],True,1,kind='cycleway',width=2.5)
        roads={r['id']:r for r in [host,member,disconnected]};p,_,_=self.compile(list(roads.values()))
        binding={'id':'side','host':1,'members':[2],'side':'right','maxDistanceMetres':6.5,'minimumOverlapMetres':10,'evidence':['https://example.org/side']}
        self.assertEqual(len(declared_deck_assemblies(roads,p,[binding])),1)
        with self.assertRaisesRegex(ValueError,'same-side overlap'):declared_deck_assemblies(roads,p,[{**binding,'side':'left'}])
        with self.assertRaisesRegex(ValueError,'not source-connected'):declared_deck_assemblies(roads,p,[{**binding,'members':[2,3]}])
        with self.assertRaisesRegex(ValueError,'Invalid source-backed'):declared_deck_assemblies(roads,p,[{**binding,'evidence':[]}])
        with self.assertRaisesRegex(ValueError,'Unvalidated bridge clearance model'):declared_deck_assemblies(roads,p,[{**binding,'clearanceModel':'bounded-local'}])

    def test_controlled_native_approaches_release_only_deck_ends_and_repair_lower_clearance(self):
        host=road(1,[(1,0,0),(2,160,0)],True,2,kind='primary')
        member=road(2,[(3,160,6),(4,0,6)],True,2,kind='primary')
        host['tags']['name']=member['tags']['name']='Shared bridge'
        approaches=[road(3,[(5,-80,0),(6,-40,0),(1,0,0)]),road(4,[(4,0,6),(7,-40,6),(8,-80,6)])]
        banks=[road(5,[(2,160,0),(9,180,0)]),road(6,[(3,160,6),(10,180,6)])]
        under=road(7,[(11,8,-20),(12,8,20)],kind='residential',width=5)
        independent=road(8,[(13,0,1000),(14,160,1000)],True,1)
        binding={'id':'approach-deck','host':1,'members':[2],'memberKind':'parallel-carriageway','side':'right',
                 'maxDistanceMetres':8,'minimumOverlapMetres':80,'ownerEndMarginMetres':12,
                 'evidence':['https://example.org/bridge'],
                 'heightControls':[{'ground':[80,-8],'deck':[80,0],'minimumRiseMetres':6,'maximumRiseMetres':8,
                                    'basis':'Estimated fixture deck range, not survey'}]}
        roads=[host,member,*approaches,*banks,under,independent]
        compile=lambda b:compile_bridge_profiles(roads,lambda x,z:10,lambda x,z:(x,z),OPTIONS,[b])
        before,old_nodes,old_evidence=compile(binding)
        self.assertTrue(any(not c['passed'] for c in old_evidence['constraints'] if c['lower']==7))
        p,n,e=compile({**binding,'approachWays':[3,4],'clearanceLowerWays':[7]})
        self.assertTrue(e['deckLinks']['applied'][-1]['clearanceRepairSamples'])
        self.assertTrue(all(c['passed'] for c in e['constraints']))
        self.assertGreater(n[1],10);self.assertGreater(n[4],10)
        self.assertEqual(n.get(5,10),10);self.assertEqual(n.get(8,10),10)
        self.assertEqual([n[2],n[3]],[10,10])
        self.assertEqual(p[8],before[8]);self.assertEqual(n[13],old_nodes[13])
        section=[resolved_height(host,p[1],s,n) for s in range(0,81,2)]
        self.assertTrue(all(b>=a-1e-5 for a,b in zip(section,section[1:])),
                        'The reference must follow the solved abutment, not descend to its obsolete DEM height')
        for k in (1,2,3,4):
            r=next(r for r in roads if r['id']==k)
            for s,node in zip(p[k]['cumulative'],r['sourceNodes']):
                self.assertAlmostEqual(resolved_height(r,p[k],s,n),n.get(node[0],10),places=5)
            knots=p[k].get('networkCorrection',[])
            for a,b in zip(knots,knots[1:]):
                self.assertLessEqual(abs(resolved_height(r,p[k],a[0],n)-resolved_height(r,p[k],b[0],n)),
                                     max(OPTIONS['maximumAddedGrade']*(b[0]-a[0]),
                                         abs(resolved_height(r,before[k],a[0],old_nodes)-resolved_height(r,before[k],b[0],old_nodes)))+1e-5)
        # A nearby road with another native ID cannot release an abutment.
        with self.assertRaisesRegex(ValueError,'native deck endpoint'):
            compile({**binding,'approachWays':[7]})
        # An impossible clearance rolls back approach nodes as well as knots.
        _,failed_nodes,failed=compile({**binding,'approachWays':[3,4],'clearanceLowerWays':[7],
                                      'heightControls':[{'ground':[80,-8],'deck':[80,0],
                                          'minimumRiseMetres':20,'maximumRiseMetres':21,'basis':'Infeasible fixture'}]})
        self.assertTrue(failed['deckLinks']['rejected'])
        self.assertNotIn(6,failed_nodes)
        self.assertEqual(failed_nodes[1],10)

    def test_unbound_stair_anchor_remains_fixed_until_the_whole_route_is_checked(self):
        spans=[road(1,[(1,0,0),(2,80,0)],True,1),road(2,[(2,80,0),(3,160,0)],True,1)]
        banks=[road(3,[(1,0,0),(4,-10,0)]),road(4,[(3,160,0),(5,170,0)])]
        stairs=road(5,[(2,80,0),(6,80,20)],kind='steps')
        without=self.compile(spans+banks)[2]['network']['fixedGroundJoins']
        with_stairs=self.compile(spans+banks+[stairs])[2]['network']['fixedGroundJoins']
        self.assertEqual(with_stairs,without+1)

    def test_isolated_underpass_fit_uses_native_approaches_without_moving_an_external_bridge(self):
        host=road(1,[(1,0,0),(2,160,0)],True,1,kind='primary')
        member=road(2,[(3,160,6),(4,0,6)],True,1,kind='primary')
        host['tags']['name']=member['tags']['name']='Shared bridge'
        approaches=[road(3,[(5,-80,0),(1,0,0)]),road(4,[(4,0,6),(8,-80,6)])]
        banks=[road(5,[(2,160,0),(9,180,0)]),road(6,[(3,160,6),(10,180,6)])]
        lower=road(7,[(11,8,-20),(12,8,20)],kind='residential',width=5)
        external=road(8,[(13,-140,0),(5,-80,0)],True,1)
        clear=road(9,[(14,-110,-20),(15,-110,20)])
        roads=[host,member,*approaches,*banks,lower,external,clear]
        ground=lambda x,z:14 if x<=-80 and z==0 else 10
        binding={'id':'isolated-pair','host':1,'members':[2],'memberKind':'parallel-carriageway',
                 'side':'right','maxDistanceMetres':8,'minimumOverlapMetres':80,
                 'evidence':['https://example.org/bridge'],'clearanceLowerWays':[7],
                 'isolatedClearanceRepair':True}
        compile=lambda bindings:compile_bridge_profiles(roads,ground,lambda x,z:(x,z),OPTIONS,bindings)
        original,old_nodes,old=compile([])
        self.assertTrue(any(not c['passed'] for c in old['constraints'] if c['lower']==7))
        self.assertTrue(all(c['passed'] for c in old['constraints'] if c['upper']==8))
        with self.assertRaisesRegex(ValueError,'Isolated clearance batch rejected'):
            compile([binding])
        profiles,nodes,new=compile([{**binding,'approachWays':[3,4]}])
        self.assertTrue(all(c['passed'] for c in new['constraints']))
        self.assertEqual([c for c in new['constraints'] if c['upper']==8],
                         [c for c in old['constraints'] if c['upper']==8])
        self.assertEqual(profiles[8],original[8]);self.assertEqual(nodes[5],old_nodes[5])
        self.assertGreater(nodes[1],old_nodes[1]);self.assertGreater(nodes[4],old_nodes[4])
        for s in (6,9,12):
            self.assertAlmostEqual(resolved_height(host,profiles[1],s,nodes),
                                   resolved_height(member,profiles[2],160-s,nodes),delta=.01)

    def test_steps_do_not_pin_a_bridge_top_to_terrain_and_keep_the_real_ground_end(self):
        host=road(1,[(1,-50,0),(2,200,0)],True,2,kind='primary',width=6)
        member=road(2,[(3,-75,20),(4,50,4),(5,180,4)],True,1,kind='cycleway',width=2.5)
        stairs=road(3,[(4,50,4),(10,50,30)],kind='steps')
        anchors=[road(4,[(1,-50,0),(7,-60,0)]),road(5,[(2,200,0),(8,210,0)]),
                 road(6,[(3,-75,20),(9,-85,20)]),road(7,[(10,50,30),(11,50,40)])]
        underpass=road(8,[(12,50,-10),(13,50,10)],kind='residential',width=5)
        binding={'id':'stair-top','host':1,'members':[2],'side':'right',
                 'maxDistanceMetres':6.5,'minimumOverlapMetres':10,'evidence':['https://example.org/stair-top']}
        height=lambda x,z:15 if z==0 and x in (-60,-50,200,210) else 10
        p,n,e=compile_bridge_profiles([host,member,stairs,underpass]+anchors,height,lambda x,z:(x,z),OPTIONS,[binding])
        self.assertTrue(any(a.get('sourceBinding',{}).get('id')=='stair-top' for a in e['deckLinks']['applied']),e['deckLinks'])
        self.assertGreater(n[4],14)
        self.assertAlmostEqual(resolved_height(stairs,p[3],0,n),n[4])
        self.assertAlmostEqual(resolved_height(stairs,p[3],p[3]['length'],n),10)

    def test_declared_carriageways_need_matching_bridge_identity_and_exclude_end_banks(self):
        from bridge_deck_links import declared_deck_assemblies
        host=road(1,[(1,0,0),(2,150,0)],True,2,kind='primary',width=6)
        member=road(2,[(3,150,-6),(4,0,-6)],True,2,kind='primary',width=6)
        host['tags']['name']=member['tags']['name']='Same Bridge'
        roads={1:host,2:member};p,_,_=self.compile([host,member])
        binding={'id':'both-carriageways','host':1,'members':[2],'side':'left','memberKind':'parallel-carriageway',
                 'maxDistanceMetres':9,'minimumOverlapMetres':20,'ownerEndMarginMetres':20,'evidence':['https://example.org/bridge']}
        result=declared_deck_assemblies(roads,p,[binding]);self.assertEqual(len(result),1)
        for _,s,_,t in result[0]['ties']:
            self.assertGreaterEqual(t,20);self.assertLessEqual(t,130)
        member['tags']['name']='Different Bridge'
        with self.assertRaisesRegex(ValueError,'matching bridge identity'):declared_deck_assemblies(roads,p,[binding])

    def test_finished_sidewalk_role_tracks_the_shared_kerb_and_explicit_source_override(self):
        from bridge_deck_links import resolve_declared_deck_offsets
        host=road(1,[(1,0,0),(2,100,0)],True,2,kind='primary')
        declaration={'id':'side','host':1,'side':'right','verticalOffsetRole':'owner-sidewalk-rise'}
        resolve=lambda rise:resolve_declared_deck_offsets([declaration],{1:host},{'kerbRise':rise})[0]['verticalOffsetMetres']
        self.assertEqual(resolve(.14),.14);self.assertEqual(resolve(.19),.19)
        self.assertNotIn('verticalOffsetMetres',declaration)
        host['tags']['sidewalk:right:kerb']='flush';self.assertEqual(resolve(.19),0)
        host['tags']['sidewalk:right:kerb']='lowered';self.assertEqual(resolve(.19),.03)
        with self.assertRaisesRegex(ValueError,'height role'):resolve_declared_deck_offsets([{**declaration,'verticalOffsetMetres':.14}],{1:host},{'kerbRise':.14})

    def test_parallel_sidewalk_binding_requires_mapped_layer_one_peers_and_isolation(self):
        from bridge_deck_links import declared_deck_assemblies
        host=road(1,[(1,0,0),(2,30,0)],True,1,kind='footway')
        peer=road(2,[(3,0,21),(4,30,21)],True,1,kind='footway')
        lower=road(3,[(5,15,-5),(6,15,26)],kind='cycleway')
        for r in (host,peer):r['tags']['footway']='sidewalk'
        p,_,_=self.compile([host,peer,lower]);roads={1:host,2:peer,3:lower}
        binding={'id':'sidewalk-peers','host':1,'members':[2],'side':'right','memberKind':'parallel-sidewalks',
                 'maxDistanceMetres':22,'minimumOverlapMetres':24,'evidence':['https://example.org/bridges'],
                 'isolatedClearanceRepair':True,'clearanceLowerWays':[3]}
        assembly,=declared_deck_assemblies(roads,p,[binding])
        self.assertEqual(assembly['members'],[{'road':2,'range':[0,30]}])
        with self.assertRaisesRegex(ValueError,'bridge host'):
            declared_deck_assemblies(roads,p,[{**binding,'isolatedClearanceRepair':False}])
        peer['tags'].pop('footway')
        with self.assertRaisesRegex(ValueError,'mapped bridge sidewalk'):
            declared_deck_assemblies(roads,p,[binding])

    def test_single_footbridge_binding_only_allows_an_isolated_layer_one_footway(self):
        from bridge_deck_links import declared_deck_assemblies
        deck=road(1,[(1,0,0),(2,30,0)],True,1,kind='footway')
        lower=road(2,[(3,15,-10),(4,15,10)],kind='footway')
        profiles,_,_=self.compile([deck,lower]);roads={1:deck,2:lower}
        binding={'id':'isolated-footbridge','host':1,'members':[],'memberKind':'single-footbridge',
                 'clearanceLowerWays':[2],'isolatedClearanceRepair':True,'evidence':['https://example.org/bridge']}
        assembly,=declared_deck_assemblies(roads,profiles,[binding])
        self.assertEqual((assembly['connector'],assembly['members'],assembly['ties']),(1,[],[]))
        for invalid in ({'members':[2]},{'side':'left'},{'isolatedClearanceRepair':False}):
            with self.assertRaises(ValueError):
                declared_deck_assemblies(roads,profiles,[{**binding,**invalid}])
        deck['tags']['layer']='2'
        with self.assertRaisesRegex(ValueError,'bridge host'):
            declared_deck_assemblies(roads,profiles,[binding])

    def test_single_road_bridge_binding_requires_isolation_without_lateral_ties(self):
        from bridge_deck_links import declared_deck_assemblies
        deck = road(1, [(1, 0, 0), (2, 50, 0)], True, 1, kind='secondary')
        lower = road(2, [(3, 25, -10), (4, 25, 10)], kind='secondary')
        profiles, _, _ = self.compile([deck, lower])
        roads = {1: deck, 2: lower}
        binding = {'id': 'isolated-road-bridge', 'host': 1, 'members': [], 'memberKind': 'single-bridge',
                   'clearanceLowerWays': [2], 'isolatedClearanceRepair': True,
                   'evidence': ['https://example.org/bridge']}
        assembly, = declared_deck_assemblies(roads, profiles, [binding])
        self.assertEqual((assembly['connector'], assembly['members'], assembly['ties']), (1, [], []))
        for invalid in ({'members': [2]}, {'side': 'left'}, {'isolatedClearanceRepair': False},
                        {'heightControls': [{'ground': [0, 0]}]}, {'graphJoins': [{'member': 2}]}):
            with self.assertRaises(ValueError):
                declared_deck_assemblies(roads, profiles, [{**binding, **invalid}])
        with self.assertRaisesRegex(ValueError, 'bridge host'):
            declared_deck_assemblies({1: {**deck, 'bridge': False}, 2: lower}, profiles, [binding])

if __name__=='__main__':
    unittest.main()
