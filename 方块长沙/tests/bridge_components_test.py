import json
from pathlib import Path
import unittest

from bridge_profiles_test import OPTIONS, road
from bridge_components import (PASS_TOLERANCE, certificate_residual, conflict_spans,
                               replay, sample_keys, solve_component)
from bridge_deck_links import component_topology
from bridge_profiles import profile_height, resolved_height
from shapely.geometry import Point


def sample(upper, lower, station, lower_station, clearance=2.5):
    return dict(upper=upper, lower=lower, x=station, z=0, station=station,
                lowerStation=lower_station, clearance=clearance)


class BridgeComponentsTests(unittest.TestCase):
    def solve(self, records, raw, ways, targets, heights=None, assemblies=(), **kwargs):
        roads = {r['id']: r for r in records}
        profiles = {}
        heights = heights or {}
        for k, r in roads.items():
            stations = [r['worldLine'].project(Point(x,z)) for _, x, z in r['sourceNodes']]
            ys = [heights.get((k, n), 0) for n, *_ in r['sourceNodes']]
            profiles[k] = dict(cumulative=stations, length=stations[-1], dem=ys,
                               original=ys, bridge=False, arch=0)
        nodes = {}

        def at(k, s):
            return resolved_height(roads[k], profiles[k], s, nodes)

        def evaluate(fields, updated):
            evaluated = []
            for c in raw:
                a, b = c['upper'], c['lower']
                y = resolved_height(roads[a], fields[a], c['station'], updated)
                floor = resolved_height(roads[b], fields[b], c['lowerStation'], updated)
                needed = floor+c['clearance']+OPTIONS['deckDepth']+OPTIONS['numericMargin']
                evaluated.append({**c, 'adoptedDeckY':y, 'requiredDeckY':needed,
                                  'passed':y>=needed-PASS_TOLERANCE})
            return evaluated

        result = solve_component(roads, profiles, nodes, evaluate(profiles,nodes), assemblies,
                                 dict(id='test', ways=ways, targetIndices=targets), OPTIONS,
                                 at, kwargs.pop('evaluate', evaluate), **kwargs)
        self.assertEqual(nodes, {})
        self.assertTrue(all('deckProfile' not in p for p in profiles.values()))
        return result

    def test_two_bridges_and_intermediate_connector_share_one_solution(self):
        a = road(1, [(1,0,0),(2,60,0)], bridge=True)
        b = road(2, [(3,80,0),(4,140,0)], bridge=True)
        link = road(3, [(2,60,0),(3,80,0)])
        roads = [a,b,link]
        for k, x in enumerate([35,55,85], 4):
            roads.append(road(k, [(k*10,x,-5),(k*10+1,x,5)]))
        rows = [sample(1,4,35,5), sample(1,5,55,5), sample(2,6,5,5)]
        result = self.solve(roads,rows,[1,2,3],[0,1,2])
        self.assertEqual(result.evidence['status'], 'verified-profile')
        self.assertEqual(result.evidence['recovered'], [0,1,2])
        profile = result.profiles[3]
        self.assertNotIn('deckProfile', profile)
        self.assertAlmostEqual(result.nodes[2], resolved_height(link, profile, 0, result.nodes))
        self.assertAlmostEqual(result.nodes[3], resolved_height(link, profile, 20, result.nodes))

    def test_ground_connector_preserves_terrain_between_untouched_native_nodes(self):
        bridge = road(1, [(1,0,0),(2,60,0)], bridge=True)
        link = road(2, [(2,60,0),(3,90,0),(4,120,0),(5,160,0)])
        lower = road(3, [(6,55,-5),(7,55,5)])
        result = self.solve([bridge,link,lower], [sample(1,3,55,5)], [1,2], [0])
        self.assertEqual(result.evidence['status'], 'verified-profile')
        profile = result.profiles[2]
        self.assertNotIn('deckProfile', profile)
        self.assertGreater(profile['networkCorrection'][0][1], 0)
        self.assertEqual(result.evidence['groundRampSpans'], {'2': [[0,30]]})
        for station, terrain in [(35,.941),(55,-.343),(80,.22),(99,-.18)]:
            elevation = terrain + resolved_height(link, profile, station, result.nodes) - profile_height(profile, station)
            self.assertLessEqual(abs(elevation-terrain), .015)

    def test_upper_and_lower_must_both_move(self):
        upper = road(1, [(1,0,0),(2,30,0)], bridge=True, layer=2)
        lower = road(2, [(3,15,-15),(4,15,15)], bridge=True, layer=1)
        row = sample(1,2,15,15)
        result = self.solve([upper,lower],[row],[1,2],[0])
        self.assertEqual(result.evidence['status'], 'verified-profile')
        self.assertGreater(result.profiles[1]['deckProfile'][1][1], 1)
        self.assertLess(result.profiles[2]['deckProfile'][1][1], -1)

    def test_lateral_offset_and_height_control(self):
        upper = road(1, [(1,0,0),(2,60,0)], bridge=True, layer=2)
        peer = road(2, [(3,0,3),(4,60,3)], bridge=True, layer=2)
        lower = road(3, [(5,30,-5),(6,30,8)])
        row = sample(1,3,30,5)
        assembly = dict(host=1, members=[dict(road=2, range=[0,60])], ties=[],
                        verticalOffset=.15, heightControls=[dict(station=30, minimumY=3, maximumY=3.1)])
        # Source ties seed component connectivity and carry the offset.
        assembly['ties'] = [(2,30,1,30)]
        result = self.solve([upper,peer,lower],[row],[1,2],[0],
                            heights={(2,3):.15,(2,4):.15}, assemblies=[assembly])
        self.assertEqual(result.evidence['status'], 'verified-profile')
        a, b = [result.profiles[k]['deckProfile'][1][1] for k in [1,2]]
        self.assertAlmostEqual(b-a,.15)
        self.assertGreaterEqual(a,3)

    def test_shared_native_crossing_has_reproducible_contradiction(self):
        a = road(1, [(1,0,0),(7,20,0),(2,40,0)], bridge=True, layer=1)
        b = road(2, [(3,20,-20),(7,20,0),(4,20,20)], bridge=True, layer=1)
        result = self.solve([a,b],[sample(1,2,20,20)],[1,2],[0])
        obstruction = result.evidence['obstruction']
        self.assertEqual(result.evidence['status'], 'infeasible')
        self.assertAlmostEqual(obstruction['minimumCommonClearanceShortfallMetres'], 2.94)
        self.assertIn(7,[r.get('node') for r in obstruction['rows'] if r['kind']=='shared-native-node'])
        balance = {}
        for row in obstruction['rows']:
            for way,s,c in row['terms']:
                balance[way,s] = balance.get((way,s),0)+c*row['weight']
        self.assertTrue(all(abs(v)<1e-8 for v in balance.values()))
        self.assertIsNone(result.profiles)

    def test_anchor_and_slope_obstruction(self):
        a = road(1, [(1,0,0),(2,20,0)], bridge=True)
        b = road(2, [(3,3,-5),(4,3,5)])
        result = self.solve([a,b],[sample(1,2,3,5)],[1],[0])
        cert = result.evidence['obstruction']
        self.assertAlmostEqual(cert['minimumCommonClearanceShortfallMetres'], 2.58)
        self.assertTrue({'slope-segment','frozen-anchor','clearance'} <= {r['kind'] for r in cert['rows']})

    def test_existing_steep_grade_cannot_worsen(self):
        a = road(1, [(1,0,0),(2,30,0)], bridge=True)
        b = road(2, [(3,10,-5),(4,10,5)])
        result = self.solve([a,b],[sample(1,2,10,5)],[1],[0],heights={(1,2):6})
        obstruction = result.evidence['obstruction']
        self.assertAlmostEqual(obstruction['minimumCommonClearanceShortfallMetres'], .94)
        span, = obstruction['conflictSpans']
        self.assertAlmostEqual(span['allowedAverageGradeUpperBound'], .2)
        self.assertAlmostEqual(span['requiredAverageGradeLowerBound'], .294)

    def test_internal_shared_anchor_turns_feasible_component_infeasible(self):
        a = road(1, [(1,0,0),(7,25,0),(2,50,0)], bridge=True, layer=1)
        b = road(2, [(3,25,-25),(7,25,0),(4,25,25)], bridge=True, layer=1)
        lower = road(3, [(5,20,-5),(6,20,5)])
        rows = [sample(1,3,20,5,clearance=1.5)]
        free = self.solve([a,b,lower],rows,[1,2],[0])
        self.assertEqual(free.evidence['status'], 'verified-profile')
        self.assertGreater(free.nodes[7], 0)
        locked = self.solve([a,b,lower],rows,[1,2],[0],frozen_anchors={7})
        self.assertEqual(locked.evidence['status'], 'infeasible')
        witness = locked.evidence['obstruction']
        self.assertTrue(any(row.get('node') == 7 and row['kind'] == 'historical-frozen-anchor'
                            for row in witness['rows']))
        span, = witness['conflictSpans']
        self.assertEqual((span['startStation'],span['endStation'],span['direction']), (20,25,'reverse'))
        self.assertEqual(span['historicalFrozenAnchorIds'], [7])
        self.assertAlmostEqual(span['allowedAverageGradeUpperBound'], .12)
        self.assertAlmostEqual(span['requiredAverageGradeLowerBound'], 1.94/5)

    def test_separate_native_occurrences_are_zeroed_on_both_ways(self):
        from unittest.mock import patch
        from scipy.optimize import linprog

        a = road(1, [(1,0,0),(7,50,0),(2,100,0)], bridge=True, layer=1)
        b = road(2, [(3,50,-50),(7,50,0),(4,50,50)], bridge=True, layer=1)
        low_a = road(3, [(5,25,-5),(6,25,5)])
        low_b = road(4, [(8,45,25),(9,55,25)])
        with patch('scipy.optimize.linprog', wraps=linprog) as solver:
            result = self.solve([a,b,low_a,low_b],[sample(1,3,25,5),sample(2,4,75,5)],
                                [1,2],[0,1],frozen_anchors={7})
        hard = solver.call_args_list[0].kwargs
        zero_pins = {(row.indices[0],row.data[0]) for i,limit in enumerate(hard['b_ub'])
                     if limit == 0 and (row := hard['A_ub'].getrow(i)).nnz == 1}
        self.assertTrue({(j,sign) for j in (2,5) for sign in (-1,1)} <= zero_pins)
        self.assertEqual(result.evidence['status'], 'verified-profile')
        self.assertNotIn(7, result.nodes)
        for way in [1,2]:
            self.assertIn([50,0],result.profiles[way]['deckProfile'])

    def test_non_single_way_witness_retains_recomputable_rows(self):
        a = road(1, [(1,0,0),(2,20,0)], bridge=True, layer=2)
        b = road(2, [(3,5,-5),(4,5,15)], bridge=True, layer=1)
        result = self.solve([a,b],[sample(1,2,5,5)],[1,2],[0])
        obstruction = result.evidence['obstruction']
        self.assertEqual(obstruction['conflictSpans'], [])
        self.assertEqual(obstruction['conflictSpanReason'], 'multiple-witness-ways-or-directions')
        self.assertEqual({row['way'] for row in obstruction['rows'] if row['kind']=='slope-segment'}, {1,2})
        self.assertLess(obstruction['residual']['weightedRhs'], 0)

    def test_invalid_farkas_vectors_are_rejected_before_serialization(self):
        import numpy as np

        matrix, limits = np.array([[1],[-1]]), np.array([0,-1])
        self.assertIsNotNone(certificate_residual(matrix, limits, np.array([1.,1.])))
        for weights in ([1.,0.],[-1e-12,1.],[0.,0.],[float('nan'),1.]):
            with self.subTest(weights=weights):
                self.assertIsNone(certificate_residual(matrix, limits, np.array(weights)))

    def test_g161_real_witnesses_replay_with_the_historical_lock(self):
        import numpy as np

        fixture = Path(__file__).with_name('fixtures')/'r184-g161-certificates.json'
        for case, target, start, required, allowed, shortfall in zip(
                json.loads(fixture.read_bytes()), [17924,17929], [7.4987794,20.2739783],
                [.285585203566,.482520910613], [.106268251012,.109891113246],
                [4.373673633567,4.328297695233], strict=True):
            with self.subTest(target=target):
                self.assertEqual(case['status'], 'infeasible')
                self.assertEqual(case['targetIndices'], list(range(17924,17930)) if target == 17924 else [17929])
                evidence = case['obstruction']
                rows = evidence['rows']
                baselines = {(way,s):y for way,s,y in evidence['baselineColumns']}
                columns = {key:i for i,key in enumerate(baselines)}
                matrix = np.zeros((len(rows),len(columns)))
                for i, row in enumerate(rows):
                    for way, s, coefficient in row['terms']:
                        matrix[i,columns[way,s]] = coefficient
                    if row['kind'] == 'finished-ribbon-grade':
                        a,b = row['baselineElevations']
                        rhs = row['maximumRise']-(b-a) if row['direction']=='forward' else (b-a)-row['minimumRise']
                        self.assertAlmostEqual(rhs,row['rhs'])
                residual = certificate_residual(matrix, [r['rhs'] for r in rows],
                                                np.array([r['weight'] for r in rows]))
                self.assertIsNotNone(residual)
                self.assertAlmostEqual(residual['weightedRhs'], -shortfall)
                spans, reason = conflict_spans(rows, baselines)
                self.assertEqual(spans,evidence['conflictSpans'])
                self.assertIsNone(reason)
                span, = spans
                self.assertEqual(span['wayId'],1485469674)
                self.assertEqual(span['sampleIndices'],[target])
                self.assertEqual(span['historicalFrozenAnchorIds'],[13618575506])
                self.assertEqual((span['direction'],span['startStation'],span['endStation']),
                                 ('reverse',start,31.889522))
                self.assertAlmostEqual(span['requiredAverageGradeLowerBound'],required)
                self.assertAlmostEqual(span['allowedAverageGradeUpperBound'],allowed)
                if target == 17929:
                    clearance, = [r for r in rows if r['kind']=='clearance']
                    self.assertAlmostEqual(clearance['requiredDeckY'],63.309996,places=6)
                    self.assertAlmostEqual(baselines[1485469674,31.889522],57.7052535,places=7)
                    self.assertAlmostEqual(span['requiredRiseLowerBound'],5.604743,places=6)

    def test_short_exported_bridge_segment_reserves_centimetre_rounding(self):
        bridge = road(1, [(1,0,0),(2,10,0)], bridge=True)
        lower = road(2, [(3,.986,-5),(4,.986,5)])
        rows = [sample(1,2,.986,5)]
        heights = {(2,3):-2.824, (2,4):-2.824}
        legacy = self.solve([bridge,lower], rows, [1], [0], heights=heights)
        deck = legacy.profiles[1]['deckProfile']
        self.assertGreater(abs(round(deck[1][1],2)-round(deck[0][1],2)), .12*.986)

        stations = lambda _: [0, 10]
        constrained = self.solve([bridge,lower], rows, [1], [0], heights=heights,
                                 ribbon_stations=stations)
        self.assertEqual(constrained.evidence['status'], 'infeasible')
        self.assertIn('finished-ribbon-grade',
                      {r['kind'] for r in constrained.evidence['obstruction']['rows']})
        heights = {(2,3):-2.835, (2,4):-2.835}
        fitted = self.solve([bridge,lower], rows, [1], [0], heights=heights,
                            ribbon_stations=stations)
        self.assertEqual(fitted.evidence['status'], 'verified-profile')
        deck = fitted.profiles[1]['deckProfile']
        self.assertLessEqual(abs(round(deck[1][1],2)-round(deck[0][1],2)), .12*.986)

    def test_stratified_interior_node_is_not_an_elevation_join(self):
        a = road(1, [(1,0,0),(7,20,0),(2,40,0)], bridge=True, layer=2)
        b = road(2, [(3,20,-20),(7,20,0),(4,20,20)], bridge=True, layer=1)
        topology = component_topology({1:a,2:b}, {1,2}, [sample(1,2,20,20)], [])
        self.assertEqual(topology['joins'], [])
        self.assertEqual(topology['stratified'], {7:[(1,1),(2,1)]})

    def test_duplicate_identities_and_failed_replay_roll_back(self):
        a = road(1, [(1,0,0),(2,60,0)], bridge=True)
        b = road(2, [(3,30,-5),(4,30,5)])
        row = sample(1,2,30,5)
        keys = list(sample_keys([row,row]))
        self.assertEqual(keys[0][:-1], keys[1][:-1])
        self.assertEqual([k[-1] for k in keys], [0,1])
        result = self.solve([a,b],[row,row],[1],[0,1])
        self.assertEqual(result.evidence['recovered'], [0,1])
        failed = self.solve([a,b],[row],[1],[0], evaluate=lambda *_: [{**row,'passed':False}])
        self.assertEqual(failed.evidence['status'], 'merged-replay')
        self.assertIsNone(failed.profiles)
        self.assertIsNone(failed.nodes)
        self.assertEqual(replay([{**row,'passed':True},{**row,'passed':False}],
                                [{**row,'passed':False},{**row,'passed':True}]),
                         dict(preserved=0,recovered=[1],regressed=[0]))

    def test_missing_source_and_roadband_are_distinguished(self):
        a = road(1, [(1,0,0),(2,60,0)], bridge=True)
        b = road(2, [(3,30,-5),(4,30,5)])
        rows = [sample(1,2,30,5)]
        self.assertEqual(self.solve([a,b],rows,[1,99],[0]).evidence['status'], 'missing-source')
        self.assertEqual(self.solve([a,b],rows,[1],[0],roadbands={2}).evidence['status'], 'missing-roadband')
