from pathlib import Path
import sys,json,copy,math,tempfile,hashlib,unittest
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'.python-deps'),str(ROOT/'scripts')]
from shapely.geometry import Point,LineString
from water_bodies import reconcile_water_junctions,validate_water_continuity,read_hydraulic_controls
from prepare_data import to_world

def flow(key,nodes,heights,tags=None):
    points=[[x,h,z] for (_,x,z),h in zip(nodes,heights)]
    return ({'sourceKey':key,'surface':{'mode':'flow-profile','points':points,'centerlineSourceKeys':[key],'basis':{'surveyed':False}}},
            {'sourceKey':key,'sourceNodes':nodes,'tags':tags or {},'geometry':LineString([(x,z) for _,x,z in nodes])})

class WaterJunctionTests(unittest.TestCase):
    def network(self):
        rows=[flow('way/1',[[1,0,0],[2,10,0]],[20,18]),flow('way/2',[[2,10,0],[3,20,0]],[27,21]),flow('way/3',[[3,20,0],[4,30,0]],[25,19])]
        return [r[0] for r in rows],[r[1] for r in rows]

    def test_directed_network_propagates_both_uphill_conflicts_without_area_or_input_order(self):
        bodies,ways=self.network();before=copy.deepcopy(bodies);report=reconcile_water_junctions(bodies,ways)
        self.assertEqual(len(report['connections']),2)
        self.assertEqual([b['surface']['points'][-1][1] for b in bodies],[18,18,18])
        reverse=copy.deepcopy(before);reconcile_water_junctions(reverse[::-1],ways[::-1]);self.assertEqual(bodies,reverse)
        for a,b in zip(before,bodies):self.assertEqual(b['surface']['continuity']['unconstrainedPoints'],a['surface']['points'])
        again=reconcile_water_junctions(bodies,ways);self.assertEqual(bodies,reverse);self.assertEqual(again,report)

    def test_an_unconnected_measured_profile_is_retained_even_when_it_rises(self):
        body,way=flow('way/measured',[[1,0,0],[2,10,0]],[10,12]);body['surface']['basis']['surveyed']=True
        before=copy.deepcopy(body);reconcile_water_junctions([body],[way]);self.assertEqual(body,before)

    def test_identical_positions_without_a_shared_osm_node_are_independent(self):
        bodies,ways=self.network();ways[1]['sourceNodes'][0][0]=999
        result=reconcile_water_junctions(bodies,ways)
        self.assertEqual(len(result['connections']),1)
        self.assertEqual(bodies[1]['surface']['points'][0][1],27)

    def test_mapped_controls_layers_and_nonestimated_surfaces_keep_their_separate_levels(self):
        for change in ['control','layer','measured','bridge']:
            with self.subTest(change=change):
                bodies,ways=self.network();controls=[]
                if change=='control':controls=[{'sourceKey':'node/2','geometry':Point(10,0),'tags':{'waterway':'weir'}}]
                if change=='layer':ways[1]['tags']['layer']='1'
                if change=='bridge':ways[1]['tags']['bridge']='aqueduct'
                if change=='measured':bodies[1]['surface']['basis']['surveyed']=True
                report=reconcile_water_junctions(bodies,ways,controls)
                self.assertTrue(report['blocked'])
                self.assertEqual(bodies[1]['surface']['points'][0][1],27)

    def test_a_cycle_is_solved_as_one_level_and_unconnected_lake_is_untouched(self):
        rows=[flow('way/1',[[1,0,0],[2,10,0]],[10,9]),flow('way/2',[[2,10,0],[3,10,10]],[20,19]),flow('way/3',[[3,10,10],[1,0,0]],[30,29])]
        lake={'sourceKey':'way/lake','surface':{'mode':'level','level':70}}
        bodies=[r[0] for r in rows]+[lake];original=copy.deepcopy(lake)
        report=reconcile_water_junctions(bodies,[r[1] for r in rows]);self.assertEqual(len(report['connections']),3)
        self.assertTrue(all(p[1]==9 for b in bodies[:-1] for p in b['surface']['points']));self.assertEqual(lake,original)

    def test_validator_rejects_rises_raised_estimates_and_broken_connection_receipts(self):
        bodies,ways=self.network();hydrology=reconcile_water_junctions(bodies,ways);catalog={'bodies':bodies,'hydrology':hydrology};validate_water_continuity(catalog)
        for change in ['rise','raised','junction','nan']:
            c=copy.deepcopy(catalog)
            if change=='rise':c['bodies'][0]['surface']['points'][-1][1]=21
            if change=='raised':c['bodies'][0]['surface']['points'][0][1]=30
            if change=='junction':c['hydrology']['connections'][0]['level']+=1
            if change=='nan':c['bodies'][0]['surface']['points'][0][1]=math.nan
            with self.assertRaises(ValueError):validate_water_continuity(c)

    def test_cached_control_node_reader_supports_unicode_paths_and_checks_original_source_hash(self):
        payload=b'<osm version="0.6"><node id="2" lat="2" lon="1" version="1"><tag k="waterway" v="weir"/></node><node id="3" lat="3" lon="1" version="1"><tag k="name" v="plain"/></node></osm>'
        with tempfile.TemporaryDirectory(prefix='water-') as d:
            path=Path(d)/'水工节点.osm';path.write_bytes(payload);receipt=Path(d)/'source.json';receipt.write_text(json.dumps({'actualSha256':hashlib.sha256(payload).hexdigest()}),encoding='utf-8')
            controls,digest=read_hydraulic_controls({'ways':[{'id':8,'tags':{'waterway':'dam'},'nodes':[[10,0,0],[11,2,0]]}]},path,receipt,lambda x,z:(x,z))
            self.assertEqual({r['sourceKey'] for r in controls},{'node/2','way/8'});self.assertEqual(digest,hashlib.sha256(payload).hexdigest())
            receipt.write_text(json.dumps({'actualSha256':'0'*64}),encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'hash mismatch'):read_hydraulic_controls({},path,receipt,lambda x,z:(x,z))

    def test_real_source_node_junctions_propagate_and_independent_static_surfaces_keep_their_level(self):
        catalog=json.loads((ROOT/'data/water-bodies.json').read_text(encoding='utf-8'))
        bodies=copy.deepcopy(catalog['bodies']);raw=json.loads((ROOT/'data/raw/changsha-world.osm.json').read_text(encoding='utf-8'));wanted={k for b in bodies for k in b['surface'].get('centerlineSourceKeys',[])}
        ways=[{'sourceKey':f'way/{r["id"]}','tags':r['tags'],'sourceNodes':[[n[0],*to_world(n[1],n[2])] for n in r['nodes']]} for r in raw['ways'] if f'way/{r["id"]}' in wanted]
        static={b['sourceKey']:copy.deepcopy(b) for b in bodies if b['surface']['mode']=='level'}
        report=reconcile_water_junctions(bodies,ways);self.assertEqual(len(report['connections']),7)
        self.assertTrue(all(abs(c['afterDeltaMeters'])<1e-6 for c in report['connections']))
        self.assertTrue({'way/1071036023','way/1395459172'}<=set(report['changedProfiles']))
        self.assertEqual(static,{b['sourceKey']:b for b in bodies if b['surface']['mode']=='level'})
        validate_water_continuity({'bodies':bodies,'hydrology':report})

if __name__=='__main__':unittest.main()
